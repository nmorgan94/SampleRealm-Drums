#include "EnvelopeModel.h"
#include <utility>

namespace srd
{
    namespace
    {
        const juce::Identifier envelopesType { "ENVELOPES" };
        const juce::Identifier envType       { "ENV" };
        const juce::Identifier nodeType      { "NODE" };
        const juce::Identifier idProp        { "id" };
        const juce::Identifier timeProp      { "t" };
        const juce::Identifier valueProp     { "v" };
        const juce::Identifier curveProp     { "c" };

        juce::ValueTree makeNode (const EnvelopeNode& n)
        {
            return juce::ValueTree (nodeType, { { timeProp, n.time }, { valueProp, n.value }, { curveProp, n.curve } });
        }

        EnvelopeNode readNode (const juce::ValueTree& node)
        {
            return { node.getProperty (timeProp, 0.0f), node.getProperty (valueProp, 0.0f), node.getProperty (curveProp, 0.0f) };
        }
    }

    //==============================================================================
    EnvelopeModel::EnvelopeModel (juce::AudioProcessorValueTreeState& s, std::vector<EnvelopeSpec> envelopeSpecs)
        : apvts (s), specs (std::move (envelopeSpecs))
    {
        jassert (! specs.empty() && specs.size() <= maxEnvelopes);

        apvts.state.addListener (this);
        reload();
    }

    EnvelopeModel::~EnvelopeModel()
    {
        apvts.state.removeListener (this);
    }

    //==============================================================================
    juce::ValueTree EnvelopeModel::createDefaultEnv (std::size_t env) const
    {
        juce::ValueTree tree (envType, { { idProp, getSpec (env).id } });

        for (const auto& n : getSpec (env).defaultNodes)
            tree.appendChild (makeNode (n), nullptr);

        return tree;
    }

    bool EnvelopeModel::sanitiseEnv (juce::ValueTree tree, std::size_t env) const
    {
        std::vector<EnvelopeNode> nodes;

        for (const auto& child : tree)
            if (child.hasType (nodeType))
                nodes.push_back (readNode (child));

        if (! getSpec (env).sanitise (nodes))
            return false;

        tree.removeAllChildren (nullptr);

        for (const auto& n : nodes)
            tree.appendChild (makeNode (n), nullptr);

        return true;
    }

    void EnvelopeModel::reload()
    {
        auto state = apvts.state;
        auto envelopes = state.getChildWithName (envelopesType);

        if (! envelopes.isValid())
        {
            envelopes = juce::ValueTree (envelopesType);
            state.appendChild (envelopes, nullptr);
        }

        for (std::size_t env = 0; env < getNumEnvelopes(); ++env)
        {
            auto tree = envelopes.getChildWithProperty (idProp, getSpec (env).id);

            if (tree.isValid() && ! sanitiseEnv (tree, env))
            {
                envelopes.removeChild (tree, nullptr);
                tree = {};
            }

            if (! tree.isValid())
                envelopes.appendChild (createDefaultEnv (env), nullptr);
        }

        undoManager.clearUndoHistory();
        ++outsideVersion;
        publish();
    }

    //==============================================================================
    juce::ValueTree EnvelopeModel::getEnvTree (std::size_t env) const
    {
        return apvts.state.getChildWithName (envelopesType).getChildWithProperty (idProp, getSpec (env).id);
    }

    std::vector<EnvelopeNode> EnvelopeModel::getNodes (std::size_t env) const
    {
        std::vector<EnvelopeNode> nodes;

        for (const auto& child : getEnvTree (env))
            nodes.push_back (readNode (child));

        return nodes;
    }

    EnvelopeData EnvelopeModel::getData (std::size_t env) const
    {
        return getSpec (env).toData (getNodes (env));
    }

    void EnvelopeModel::publish()
    {
        Snapshot snapshot;

        for (std::size_t env = 0; env < getNumEnvelopes(); ++env)
            snapshot[env] = getData (env);

        {
            const juce::SpinLock::ScopedLockType lock (publishLock);
            std::copy_n (snapshot.begin(), getNumEnvelopes(), published.begin());
        }

        for (std::size_t env = 0; env < getNumEnvelopes(); ++env)
            durations[env].store (snapshot[env].getDuration());

        ++version;
    }

    bool EnvelopeModel::tryGetLatest (Snapshot& snapshot, juce::uint32& lastVersion) noexcept
    {
        const auto current = version.load();

        if (current == lastVersion)
            return false;

        const juce::SpinLock::ScopedTryLockType lock (publishLock);

        if (! lock.isLocked())
            return false;

        std::copy_n (published.begin(), getNumEnvelopes(), snapshot.begin());
        lastVersion = current;
        return true;
    }

    //==============================================================================
    int EnvelopeModel::getNumNodes (std::size_t env) const
    {
        return getEnvTree (env).getNumChildren();
    }

    EnvelopeNode EnvelopeModel::getNode (std::size_t env, int index) const
    {
        return readNode (getEnvTree (env).getChild (index));
    }

    // A whole envelope replaced. Those of one undo step become one
    class EnvelopeModel::ReplaceNodes final : public juce::UndoableAction
    {
    public:
        ReplaceNodes (EnvelopeModel& m, std::size_t e, std::vector<EnvelopeNode> b, std::vector<EnvelopeNode> a)
            : model (m), env (e), before (std::move (b)), after (std::move (a)) {}

        bool perform() override
        {
            model.replaceNodes (env, after);
            return true;
        }

        bool undo() override
        {
            model.replaceNodes (env, before);
            return true;
        }

        juce::UndoableAction* createCoalescedAction (juce::UndoableAction* next) override
        {
            if (const auto* later = dynamic_cast<ReplaceNodes*> (next); later != nullptr && later->env == env)
                return new ReplaceNodes (model, env, before, later->after);

            return nullptr;
        }

    private:
        EnvelopeModel& model;
        const std::size_t env;
        const std::vector<EnvelopeNode> before, after;
    };

    void EnvelopeModel::replaceNodes (std::size_t env, const std::vector<EnvelopeNode>& nodes)
    {
        auto tree = getEnvTree (env);
        tree.removeAllChildren (nullptr);

        for (const auto& n : nodes)
            tree.appendChild (makeNode (n), nullptr);

        publish();

        if (onUserEdit != nullptr)
            onUserEdit();
    }

    void EnvelopeModel::setNodes (std::size_t env, std::vector<EnvelopeNode> nodes)
    {
        if (getSpec (env).sanitise (nodes))
            undoManager.perform (new ReplaceNodes (*this, env, getNodes (env), std::move (nodes)));
    }

    void EnvelopeModel::undo()
    {
        if (undoManager.undo())
            ++outsideVersion;
    }

    void EnvelopeModel::redo()
    {
        if (undoManager.redo())
            ++outsideVersion;
    }

    //==============================================================================
    void EnvelopeModel::valueTreeRedirected (juce::ValueTree&)
    {
        reload();
    }
}
