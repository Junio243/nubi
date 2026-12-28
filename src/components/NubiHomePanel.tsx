import React, { useMemo, useRef, useState } from "react";
import { ArrowUp, Paperclip, SlidersHorizontal, X } from "lucide-react";
import { NubiStage3D } from "./NubiStage3D";
import { QuickConnectCard } from "./QuickConnectCard";
import { detectIntentWhispers } from "./intentWhisper";
import type { RoomThemeId, SanctuaryDomain, SanctuaryMood, TimeOfDayMode } from "./sanctuary3d";
import type { AccessoryKind, Species } from "./NubiMascot";
import type { NubiAppearancePrefs, ProviderConfig } from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

interface NubiHomePanelProps {
  locale: Locale;
  dark: boolean;
  accentColor: string;
  hasReadyProvider: boolean;
  providers: ProviderConfig[];
  appearance: NubiAppearancePrefs;
  onAppearanceChange: (next: NubiAppearancePrefs) => void;
  onSubmitGoal: (text: string) => Promise<void> | void;
  onConnected: () => Promise<void>;
  onOpenAdvancedProviders: () => void;
  onTypingChange?: (typing: boolean) => void;
  initialDraft?: string;
  moodOverride?: SanctuaryMood;
}

const ROOM_THEMES: RoomThemeId[] = ["cloud-room", "wood-studio", "star-garden"];
const TIME_MODES: TimeOfDayMode[] = ["auto", "morning", "day", "sunset", "night"];
const SPECIES_OPTIONS: Species[] = ["cloud", "bunny", "cat", "fox", "bear", "star", "ghost", "sprout", "jelly"];
const ACCESSORY_OPTIONS: AccessoryKind[] = ["none", "halo", "bow", "glasses", "headphones", "beret", "crown", "leaf", "scarf", "flower"];
const EYE_OPTIONS: Array<"round" | "sparkle" | "happy" | "sleepy"> = ["round", "sparkle", "happy", "sleepy"];
const COLOR_OPTIONS = ["#8B76F6", "#F7A6C4", "#8EC8F6", "#F4B97A", "#6DC9AC", "#D6B7FF", "#FFE2A6"];

export const NubiHomePanel: React.FC<NubiHomePanelProps> = ({
  locale,
  dark,
  accentColor,
  hasReadyProvider,
  providers,
  appearance,
  onAppearanceChange,
  onSubmitGoal,
  onConnected,
  onOpenAdvancedProviders,
  onTypingChange,
  initialDraft = "",
  moodOverride,
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale);
  const [draft, setDraft] = useState(initialDraft);
  const [sending, setSending] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [highlightConnect, setHighlightConnect] = useState(false);
  const [attachedFile, setAttachedFile] = useState<string>("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const whispers = useMemo(() => detectIntentWhispers(draft), [draft]);
  const primaryDomain: SanctuaryDomain = whispers[0]?.domain ?? "general";

  const mood: SanctuaryMood = useMemo(() => {
    if (moodOverride) return moodOverride;
    if (!hasReadyProvider) return "sleeping";
    if (sending) return "thinking";
    if (draft.trim().length > 3) return "thinking";
    return "idle";
  }, [moodOverride, hasReadyProvider, sending, draft]);

  const handleChange = (val: string) => {
    setDraft(val);
    onTypingChange?.(val.trim().length > 0);
  };

  const submitPrompt = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || sending) return;
    if (!hasReadyProvider) {
      setHighlightConnect(true);
      window.setTimeout(() => setHighlightConnect(false), 1800);
      return;
    }
    const textWithFile = attachedFile
      ? `${clean}\n\n[${pt ? "Arquivo anexado" : "Attached file"}: ${attachedFile}]`
      : clean;
    setSending(true);
    try {
      setDraft("");
      setAttachedFile("");
      onTypingChange?.(false);
      await onSubmitGoal(textWithFile);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitPrompt(draft);
    }
  };

  const updateLook = (patch: Partial<NubiAppearancePrefs>) => {
    onAppearanceChange({ ...appearance, ...patch });
  };

  return (
    <section className="nubi2-home" data-testid="sanctuary-welcome">
      <div className="nubi2-home-stage-wrap">
        <NubiStage3D
          variant="home"
          mood={mood}
          domain={primaryDomain}
          accentColor={appearance.color || accentColor}
          dark={dark}
          roomTheme={appearance.roomTheme}
          timeOfDay={appearance.timeOfDay}
          look={{
            species: appearance.species as Species,
            color: appearance.color,
            accessory: appearance.accessory,
            eyes: appearance.eyes,
          }}
          hideFooter
          pt={pt}
        />
        <div className="nubi2-home-stage-fade" aria-hidden="true" />

        <div className="nubi2-customize-anchor">
          <button
            type="button"
            className="nubi2-customize-btn"
            data-testid="btn-home-customize"
            aria-expanded={customOpen}
            onClick={() => setCustomOpen((v) => !v)}
          >
            {customOpen ? <X size={14} aria-hidden="true" /> : <SlidersHorizontal size={14} aria-hidden="true" />}
            <span>{customOpen ? tr.nubi2.home.closeCustomize : tr.nubi2.home.customize}</span>
          </button>

          {customOpen && (
            <div
              className="nubi2-customize-popover"
              role="dialog"
              aria-label={tr.nubi2.home.customize}
              data-testid="home-customize-popover"
            >
              <div className="nubi2-cust-group">
                <span className="nubi2-cust-label">{tr.nubi2.customizer.roomLabel}</span>
                <div className="nubi2-chip-row">
                  {ROOM_THEMES.map((room) => (
                    <button
                      key={room}
                      type="button"
                      className={`nubi2-mini-chip ${appearance.roomTheme === room ? "is-active" : ""}`}
                      onClick={() => updateLook({ roomTheme: room })}
                    >
                      {tr.nubi2.customizer.rooms[room]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="nubi2-cust-group">
                <span className="nubi2-cust-label">{tr.nubi2.customizer.timeLabel}</span>
                <div className="nubi2-chip-row">
                  {TIME_MODES.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`nubi2-mini-chip ${appearance.timeOfDay === mode ? "is-active" : ""}`}
                      data-testid={`time-mode-${mode}`}
                      onClick={() => updateLook({ timeOfDay: mode })}
                    >
                      {tr.nubi2.customizer.times[mode]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="nubi2-cust-group">
                <span className="nubi2-cust-label">{tr.nubi2.customizer.speciesLabel}</span>
                <div className="nubi2-chip-row">
                  {SPECIES_OPTIONS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      className={`nubi2-mini-chip ${appearance.species === sp ? "is-active" : ""}`}
                      onClick={() => updateLook({ species: sp })}
                    >
                      {tr.nubi2.customizer.species[sp]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="nubi2-cust-group">
                <span className="nubi2-cust-label">{tr.nubi2.customizer.colorLabel}</span>
                <div className="nubi2-swatch-row">
                  {COLOR_OPTIONS.map((col) => (
                    <button
                      key={col}
                      type="button"
                      className={`nubi2-color-dot ${appearance.color === col ? "is-active" : ""}`}
                      style={{ background: col }}
                      aria-label={col}
                      onClick={() => updateLook({ color: col })}
                    />
                  ))}
                </div>
              </div>

              <div className="nubi2-cust-row">
                <label className="nubi2-cust-select-wrap">
                  <span className="nubi2-cust-label">{tr.nubi2.customizer.accessoryLabel}</span>
                  <select
                    className="input nubi2-select"
                    value={appearance.accessory}
                    onChange={(e) => updateLook({ accessory: e.target.value as AccessoryKind })}
                  >
                    {ACCESSORY_OPTIONS.map((acc) => (
                      <option key={acc} value={acc}>
                        {tr.nubi2.customizer.accessories[acc as keyof typeof tr.nubi2.customizer.accessories] ?? acc}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="nubi2-cust-select-wrap">
                  <span className="nubi2-cust-label">{tr.nubi2.customizer.eyesLabel}</span>
                  <select
                    className="input nubi2-select"
                    value={appearance.eyes}
                    onChange={(e) =>
                      updateLook({
                        eyes: e.target.value as "round" | "sparkle" | "happy" | "sleepy",
                      })
                    }
                  >
                    {EYE_OPTIONS.map((eye) => (
                      <option key={eye} value={eye}>
                        {tr.nubi2.customizer.eyes[eye]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="nubi2-home-center">
        <h2 className="nubi2-home-headline">{tr.nubi2.home.headline}</h2>

        {!hasReadyProvider && (
          <div className="nubi2-home-connect-wrap">
            <QuickConnectCard
              pt={pt}
              providers={providers}
              onConnected={onConnected}
              onOpenAdvancedProviders={onOpenAdvancedProviders}
              highlighted={highlightConnect}
            />
          </div>
        )}

        <form
          className="nubi2-composer-shell"
          onSubmit={(e) => {
            e.preventDefault();
            void submitPrompt(draft);
          }}
        >
          <input
            ref={fileRef}
            type="file"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) setAttachedFile(file.name);
            }}
          />
          <button
            type="button"
            className="nubi2-attach-btn"
            aria-label={tr.nubi2.home.attachAria}
            title={tr.nubi2.home.attachAria}
            onClick={() => fileRef.current?.click()}
          >
            <Paperclip size={18} aria-hidden="true" />
          </button>

          <div className="nubi2-composer-field">
            {attachedFile && (
              <span className="nubi2-file-chip">
                {attachedFile}
                <button type="button" onClick={() => setAttachedFile("")} aria-label={tr.actions.cancel}>
                  <X size={11} />
                </button>
              </span>
            )}
            <textarea
              rows={1}
              className="nubi2-composer-input"
              data-testid="chat-composer-input"
              value={draft}
              onChange={(e) => handleChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={tr.nubi2.home.placeholder}
              aria-label={tr.nubi2.home.placeholder}
            />
          </div>

          <button
            type="submit"
            className="nubi2-send-btn"
            data-testid="chat-send-btn"
            disabled={sending || !draft.trim()}
            aria-label={tr.nubi2.home.sendAria}
            title={tr.nubi2.home.sendAria}
          >
            <ArrowUp size={19} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </form>

        {whispers.length > 0 && (
          <div className="nubi2-whisper-row" role="status" aria-live="polite">
            {whispers.map((w) => (
              <span
                key={w.id}
                className="nubi2-whisper-pill"
                style={{ ["--whisper-accent" as string]: w.accent }}
              >
                <span className="nubi2-whisper-dot" aria-hidden="true" />
                {pt ? w.labelPt : w.labelEn}
              </span>
            ))}
          </div>
        )}

        <nav className="nubi2-quick-actions" aria-label={pt ? "Ações rápidas" : "Quick actions"}>
          {tr.nubi2.home.quickActions.map((act, idx) => (
            <React.Fragment key={act.id}>
              {idx > 0 && <span className="nubi2-quick-divider" aria-hidden="true" />}
              <button
                type="button"
                className="nubi2-quick-action-btn"
                data-testid={`quick-action-${act.id}`}
                onClick={() => void submitPrompt(act.prompt)}
              >
                {act.label}
              </button>
            </React.Fragment>
          ))}
        </nav>
      </div>
    </section>
  );
};
