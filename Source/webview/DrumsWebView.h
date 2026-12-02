#pragma once

#include "../PluginProcessor.h"

//==============================================================================
/** The editor: the shared WebView one, with Drums' own functions and events. Their page side is ui/src/plugin/pluginBackend.ts. */
juce::AudioProcessorEditor* createDrumsWebViewEditor (AudioPluginAudioProcessor&);
