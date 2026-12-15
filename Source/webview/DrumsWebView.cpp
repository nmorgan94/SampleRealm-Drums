// The page side of these names is ui/src/plugin/pluginBackend.ts
#include "DrumsWebView.h"
#include "../dsp/PreviewRenderer.h"
#include "../shared/DrumInfoJson.h"
#include <webview_editor/webview_editor.h>

namespace
{
    // As EDITOR_WIDTH and EDITOR_HEIGHT in ui/src/Editor.tsx
    constexpr int editorWidth = 1080;
    constexpr int editorHeight = 610;

    using Args = juce::Array<juce::var>;
    using Completion = juce::WebBrowserComponent::NativeFunctionCompletion;
    using Options = juce::WebBrowserComponent::Options;

    // Display units, by DrumEnvelopes::Index
    juce::var envelopesVar (const srd::EnvelopeModel& model)
    {
        juce::Array<juce::var> envelopes;

        for (std::size_t env = 0; env < model.getNumEnvelopes(); ++env)
        {
            juce::Array<juce::var> nodes;

            for (int i = 0; i < model.getNumNodes (env); ++i)
            {
                const auto node = model.getNode (env, i);
                auto object = std::make_unique<juce::DynamicObject>();
                object->setProperty ("time", node.time);
                object->setProperty ("value", node.value);
                object->setProperty ("curve", node.curve);
                nodes.add (juce::var (object.release()));
            }

            envelopes.add (nodes);
        }

        return envelopes;
    }

    std::vector<srd::EnvelopeNode> nodesFrom (const juce::var& list)
    {
        std::vector<srd::EnvelopeNode> nodes;

        if (const auto* array = list.getArray())
            for (const auto& node : *array)
                nodes.push_back ({ node["time"], node["value"], node["curve"] });

        return nodes;
    }

    // By instrument
    using Notes = std::array<int, 3>;

    Notes lastNotes (const AudioPluginAudioProcessor& processor)
    {
        using Instrument = Parameters::Instrument;

        return { processor.getLastNote (Instrument::kick),
                 processor.getLastNote (Instrument::snare),
                 processor.getLastNote (Instrument::cymbal) };
    }

    juce::var intsVar (std::span<const int> values)
    {
        juce::Array<juce::var> vars;

        for (const auto value : values)
            vars.add (value);

        return vars;
    }

    // What one editor's page has seen, and its preview. Kept by the functions the editor holds
    struct Page
    {
        explicit Page (AudioPluginAudioProcessor& p)
            : processor (p),
              lastEnvelopeVersion (p.getEnvelopeModel().getOutsideVersion()),
              lastHitCount (p.getHitCount()),
              lastSentNotes (lastNotes (p)),
              lastSteps (p.getLoopSteps()),
              lastPlayingStep (p.getPlayingStep())
        {
            previewRenderer.prepare();
        }

        Options withFunctions (Options options)
        {
            return options
                .withNativeFunction ("setEnvelope", [this] (const Args& args, Completion complete)
                {
                    auto& model = processor.getEnvelopeModel();
                    const int env = args[0];

                    if (env >= 0 && std::cmp_less (env, model.getNumEnvelopes()))
                        model.setNodes (static_cast<std::size_t> (env), nodesFrom (args[1]));

                    complete ({});
                })
                .withNativeFunction ("beginEnvelopeEdit", [this] (const Args&, Completion complete)
                {
                    processor.getEnvelopeModel().beginEdit();
                    complete ({});
                })
                .withNativeFunction ("undoEnvelope", [this] (const Args&, Completion complete)
                {
                    processor.getEnvelopeModel().undo();
                    complete ({});
                })
                .withNativeFunction ("redoEnvelope", [this] (const Args&, Completion complete)
                {
                    processor.getEnvelopeModel().redo();
                    complete ({});
                })
                .withNativeFunction ("audition", [this] (const Args& args, Completion complete)
                {
                    processor.triggerAudition (args[0]);
                    complete ({});
                })
                .withNativeFunction ("setLoop", [this] (const Args& args, Completion complete)
                {
                    processor.setLoop (args[0], args[1]);
                    complete ({});
                })
                .withNativeFunction ("setLoopStep", [this] (const Args& args, Completion complete)
                {
                    // The page has its own edit already, unless a change it hasn't seen is waiting
                    const auto seen = processor.getLoopSteps() == lastSteps;
                    processor.setLoopStep (args[0], args[1]);

                    if (seen)
                        lastSteps = processor.getLoopSteps();

                    complete ({});
                })
                // One hit for the waveform, its samples as base64 Float32
                .withNativeFunction ("preview", [this] (const Args& args, Completion complete)
                {
                    const auto preview = previewRenderer.render (processor.getDrumSettings(), processor.getDrumEnvelopes(), args[0], args[1]);

                    auto result = std::make_unique<juce::DynamicObject>();
                    result->setProperty ("samples", juce::Base64::toBase64 (preview.samples, sizeof (float) * static_cast<size_t> (preview.numSamples)));
                    result->setProperty ("sampleRate", PreviewRenderer::sampleRate);
                    result->setProperty ("tailHz", preview.tailHz);
                    complete (juce::var (result.release()));
                })
                .withInitialisationData ("drumInfo", juce::String (drumInfoJson()))
                .withInitialisationData ("envelopes", juce::JSON::toString (envelopesVar (processor.getEnvelopeModel()), true))
                .withInitialisationData ("lastNotes", juce::JSON::toString (intsVar (lastSentNotes), true))
                .withInitialisationData ("loopPattern", processor.getLoopPattern())
                .withInitialisationData ("looping", processor.isLooping())
                .withInitialisationData ("loopSteps", juce::JSON::toString (intsVar (lastSteps), true))
                .withInitialisationData ("playingStep", lastPlayingStep);
        }

        void tick (const WebViewEditor::EmitEvent& emit)
        {
            // Presets and state restores; the page's own edits aren't sent back
            auto& model = processor.getEnvelopeModel();

            if (const auto version = model.getOutsideVersion(); version != lastEnvelopeVersion)
            {
                lastEnvelopeVersion = version;
                emit ("envelopes", envelopesVar (model));
            }

            // Before the hit, so the page has the note when it flashes
            if (const auto notes = lastNotes (processor); notes != lastSentNotes)
            {
                lastSentNotes = notes;
                emit ("lastNotes", intsVar (notes));
            }

            if (const auto hits = processor.getHitCount(); hits != lastHitCount)
            {
                lastHitCount = hits;

                auto hit = std::make_unique<juce::DynamicObject>();
                hit->setProperty ("note", processor.getLastNote());
                hit->setProperty ("level", processor.getLastHitLevel());
                hit->setProperty ("velocity", processor.getLastHitVelocity());
                emit ("hit", juce::var (hit.release()));
            }

            // A new pattern or instrument; the page's own edits aren't sent back
            if (const auto steps = processor.getLoopSteps(); steps != lastSteps)
            {
                lastSteps = steps;
                emit ("loopSteps", intsVar (steps));
            }

            if (const auto playing = processor.getPlayingStep(); playing != lastPlayingStep)
            {
                lastPlayingStep = playing;
                emit ("playingStep", playing);
            }
        }

        AudioPluginAudioProcessor& processor;
        PreviewRenderer previewRenderer;
        juce::uint32 lastEnvelopeVersion, lastHitCount;
        Notes lastSentNotes;
        Patterns::Part lastSteps;
        int lastPlayingStep;
    };
}

//==============================================================================
juce::AudioProcessorEditor* createDrumsWebViewEditor (AudioPluginAudioProcessor& processor)
{
    const auto page = std::make_shared<Page> (processor);

    WebViewEditor::Plugin plugin { .specs = ParameterSpecs::all,
                                   .parameters = processor.getAPVTS(),
                                   .presets = &processor.getPresetManager(),
                                   .meter = &processor.getOutputMeter(),
                                   .updates = &processor.getUpdateCheck(),
                                   .width = editorWidth,
                                   .height = editorHeight,
                                   // --color-background in ui/src/styles.css
                                   .background = juce::Colour (0xff0b0908),
                                   .onTick = [page] (const WebViewEditor::EmitEvent& emit) { page->tick (emit); },
                                   .withOptions = [page] (Options options) { return page->withFunctions (std::move (options)); } };

   #if JUCE_MODULE_AVAILABLE_moonbase
    processor.getLicence().addTo (plugin);
   #endif

    return new WebViewEditor (processor, plugin);
}
