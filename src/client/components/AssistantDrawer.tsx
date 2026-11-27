import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Send, X } from 'lucide-react';
import { useGuidance } from '../context/GuidanceContext.js';

export function AssistantDrawer() {
  const { state, actions, meta } = useGuidance();
  const {
    isAssistantOpen,
    committedLocation,
    committedHousehold,
    assistantMessages,
    includeAssistantHistory,
    guidance,
  } = state;
  const { isAskingAssistant, assistantError } = meta;

  const [question, setQuestion] = useState('');
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isAssistantOpen) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (previousFocusRef.current) {
      if (previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
      }
      previousFocusRef.current = null;
    }
  }, [isAssistantOpen]);

  useEffect(() => {
    if (!isAssistantOpen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        actions.setAssistantOpen(false);
        return;
      }

      if (event.key === 'Tab' && drawerRef.current) {
        const selector =
          'a[href], button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(selector),
        ).filter((el) => {
          if (el.getClientRects().length === 0) return false;
          const detailsParent = el.closest('details');
          if (detailsParent && !detailsParent.open && el.tagName !== 'SUMMARY') {
            return false;
          }
          return true;
        });
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || !drawerRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !drawerRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actions, isAssistantOpen]);

  if (!isAssistantOpen) {
    return null;
  }

  const suggestedPrompts = [
    `What is the safest outdoor window in ${committedLocation.city} today?`,
    `How much does ${committedHousehold.cookingFuel.replaceAll('_', ' ')} affect our indoor PM2.5?`,
    'Which unselected action delivers the biggest extra drop in inhaled PM2.5?',
  ];

  const submitQuestion = async (text: string) => {
    if (isAskingAssistant) return;
    const trimmed = text.trim();
    if (!trimmed) {
      await actions.askAssistant('');
      inputRef.current?.focus();
      return;
    }
    setQuestion('');
    await actions.askAssistant(trimmed);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitQuestion(question);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitQuestion(question);
    }
  };

  const latestProvider =
    assistantMessages
      .slice()
      .reverse()
      .find((m) => m.providerMeta)?.providerMeta ?? guidance.providerMeta;

  return (
    <div
      className="drawer-backdrop no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          actions.setAssistantOpen(false);
        }
      }}
    >
      <aside
        ref={drawerRef}
        id="assistant-drawer"
        className="assistant-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assistant-title"
      >
        <div className="drawer-header">
          <div className="min-w-0">
            <h2 id="assistant-title" className="section-heading">
              Household Air Guide
            </h2>
            <p className="field-hint">
              Grounded in {committedLocation.city} ({committedLocation.pm25} µg/m³) and
              your active household plan.
            </p>
          </div>
          <button
            type="button"
            className="btn"
            aria-label="Close assistant"
            onClick={() => actions.setAssistantOpen(false)}
          >
            <X size={16} aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>

        <div className="drawer-body">
          <details className="session-details">
            <summary>Session and engine info</summary>
            <div className="session-details-body">
              <p>
                Active engine:{' '}
                <strong>
                  {latestProvider.engine === 'live-llm'
                    ? `Live LLM (${latestProvider.model ?? 'configured'})`
                    : 'Local Reasoning Engine'}
                </strong>
              </p>
              <p>
                Optional Gemini, OpenAI, or Ollama adapters are configured on the server
                via environment variables; local reasoning operates without external keys.
              </p>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={includeAssistantHistory}
                  onChange={(e) =>
                    actions.setIncludeAssistantHistory(e.target.checked)
                  }
                />
                <span>Include prior conversation turns</span>
              </label>
              <div>
                <button
                  type="button"
                  className="btn btn-subtle"
                  onClick={() => actions.clearAssistantHistory()}
                >
                  Clear conversation
                </button>
              </div>
            </div>
          </details>

          <div className="suggested-prompts" aria-label="Quick topics">
            <span className="field-label">Suggested questions</span>
            {suggestedPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="prompt-chip"
                disabled={isAskingAssistant}
                onClick={() => void submitQuestion(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>

          <div
            className="assistant-thread"
            aria-live="polite"
            aria-relevant="additions"
          >
            {assistantMessages.map((turn) => (
              <div
                key={turn.id}
                className={
                  turn.role === 'user'
                    ? 'assistant-turn assistant-turn--user'
                    : 'assistant-turn assistant-turn--assistant'
                }
              >
                <div className="assistant-turn-role">
                  {turn.role === 'user' ? 'You' : 'Winter Smog Assistant'}
                </div>
                <p className="prose-measure">{turn.content}</p>

                {turn.impactHighlight ? (
                  <div className="impact-highlight-card">
                    <div className="impact-highlight-metric">
                      {turn.impactHighlight.metric}:{' '}
                      <span className="tabular-nums">{turn.impactHighlight.delta}</span>
                    </div>
                    <p className="field-hint">{turn.impactHighlight.explanation}</p>
                  </div>
                ) : null}

                {turn.followUpSuggestions && turn.followUpSuggestions.length > 0 ? (
                  <div className="followup-chips">
                    {turn.followUpSuggestions.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="prompt-chip"
                        disabled={isAskingAssistant}
                        onClick={() => void submitQuestion(chip)}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}

            {isAskingAssistant ? (
              <div className="assistant-turn assistant-turn--assistant">
                <div className="assistant-turn-role">Winter Smog Assistant</div>
                <p>Thinking…</p>
              </div>
            ) : null}
          </div>
        </div>

        <form className="drawer-footer" noValidate onSubmit={handleSubmit}>
          <label htmlFor="assistant-question" className="field-label">
            Ask a follow-up about timing, indoor air, or trade-offs
          </label>
          <textarea
            ref={inputRef}
            id="assistant-question"
            name="question"
            autoComplete="off"
            maxLength={1000}
            placeholder="e.g., Is it safer to cook with the window open at 14:00?…"
            value={question}
            aria-invalid={assistantError ? 'true' : undefined}
            aria-describedby={assistantError ? 'err-assistant-question' : undefined}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {assistantError ? (
            <p id="err-assistant-question" className="field-error" role="alert">
              {assistantError}
            </p>
          ) : null}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={isAskingAssistant}
          >
            <Send size={15} aria-hidden="true" />
            <span>{isAskingAssistant ? 'Thinking…' : 'Send question'}</span>
          </button>
        </form>
      </aside>
    </div>
  );
}
