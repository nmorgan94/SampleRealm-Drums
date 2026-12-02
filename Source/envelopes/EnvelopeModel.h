#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include "../shared/DrumEnvelopes.h"

namespace srd
{
    //==============================================================================
    class EnvelopeModel : private juce::ValueTree::Listener
    {
    public:
        static constexpr std::size_t maxEnvelopes = 8;
        using Snapshot = std::array<EnvelopeData, maxEnvelopes>;

        EnvelopeModel (juce::AudioProcessorValueTreeState&, std::vector<EnvelopeSpec>);
        ~EnvelopeModel() override;

        std::size_t getNumEnvelopes() const noexcept           { return specs.size(); }
        const EnvelopeSpec& getSpec (std::size_t env) const    { return specs[env]; }

        /** Validates the envelopes in the current state tree, creating defaults for any
            that are missing, then publishes them. */
        void reload();

        //==============================================================================
        /** Audio thread. Copies the latest envelopes if they changed since lastVersion.
            Returns false, leaving the snapshot untouched, if nothing changed or the lock is busy. */
        bool tryGetLatest (Snapshot&, juce::uint32& lastVersion) noexcept;

        /** Bumped by every change but setNodes, so the editor sends the page only presets, state
            restores, undos and redos. Message thread. */
        juce::uint32 getOutsideVersion() const noexcept        { return outsideVersion; }

        /** Seconds until the envelope's last node. Safe from any thread. */
        float getDuration (std::size_t env) const noexcept     { return durations[env].load(); }

        //==============================================================================
        // Message thread editing API. Values are in display units.
        int getNumNodes (std::size_t env) const;
        EnvelopeNode getNode (std::size_t env, int index) const;

        /** Replaces the whole envelope, sorted, spaced and clamped as a loaded one is. One undo step
            with the others since beginEdit. Fewer than two nodes are ignored. */
        void setNodes (std::size_t env, std::vector<EnvelopeNode>);

        /** Starts an undo step: a drag, or a single edit. */
        void beginEdit()                                       { undoManager.beginNewTransaction(); }
        void undo();
        void redo();

        /** Converted data for evaluation, in the interpolation domain. */
        EnvelopeData getData (std::size_t env) const;

        /** Called on the message thread after an edit, but not after reload(). */
        std::function<void()> onUserEdit;

    private:
        juce::AudioProcessorValueTreeState& apvts;
        const std::vector<EnvelopeSpec> specs;
        juce::UndoManager undoManager;

        juce::SpinLock publishLock;
        Snapshot published;
        std::array<std::atomic<float>, maxEnvelopes> durations {};
        std::atomic<juce::uint32> version { 0 };
        juce::uint32 outsideVersion = 0;

        class ReplaceNodes;

        juce::ValueTree getEnvTree (std::size_t env) const;
        std::vector<EnvelopeNode> getNodes (std::size_t env) const;
        void replaceNodes (std::size_t env, const std::vector<EnvelopeNode>&);
        juce::ValueTree createDefaultEnv (std::size_t env) const;
        bool sanitiseEnv (juce::ValueTree, std::size_t env) const;
        void publish();

        // A preset or a state restore
        void valueTreeRedirected (juce::ValueTree&) override;

        JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (EnvelopeModel)
    };
}
