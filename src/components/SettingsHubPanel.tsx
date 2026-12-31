import React, { useState } from "react";
import {
  Bot,
  Cpu,
  FolderGit2,
  Globe,
  Moon,
  Palette,
  PlugZap,
  Shield,
  Sparkles,
  Sun,
  Terminal,
  Wifi,
  Workflow,
  Zap,
} from "lucide-react";
import { PlushSceneStage, type PlushMood } from "./PlushSceneStage";
import { ProvidersPanel } from "./ProvidersPanel";
import { QuickConnectCard } from "./QuickConnectCard";
import type { Companion3DState, RoomThemeId, TimeOfDayMode } from "./sanctuary3d";
import type { AccessoryKind, Species } from "./NubiMascot";
import type { Notify, NubiAppearancePrefs, ProviderConfig } from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

type SettingsTab = "connection" | "companion" | "advanced";

interface SettingsHubPanelProps {
  locale: Locale;
  theme: "light" | "dark";
  palette: "lavender" | "peach" | "mint" | "berry";
  accentColor: string;
  providers: ProviderConfig[];
  hasReadyProvider: boolean;
  appearance: NubiAppearancePrefs;
  onAppearanceChange: (next: NubiAppearancePrefs) => void;
  onThemeChange: (next: "light" | "dark") => void;
  onPaletteChange: (next: "lavender" | "peach" | "mint" | "berry") => void;
  onLocaleChange?: (next: Locale) => void;
  onRefresh: () => Promise<void>;
  onOpenAdvancedSection: (section: string) => void;
  onNotify: Notify;
  initialTab?: SettingsTab;
}

function mapPreviewToPlushMood(state: Companion3DState): PlushMood {
  switch (state) {
    case "researching":
      return "researching";
    case "coding":
    case "thinking":
    case "collaborating":
      return "working";
    case "approval":
      return "approval";
    case "done":
      return "celebrating";
    case "error":
      return "error";
    case "sleeping":
      return "resting";
    case "idle":
    default:
      return "home";
  }
}

const ALL_STATES: Companion3DState[] = [
  "idle",
  "researching",
  "coding",
  "thinking",
  "approval",
  "done",
  "error",
  "sleeping",
  "collaborating",
];

const ROOM_THEMES: RoomThemeId[] = ["cloud-room", "wood-studio", "star-garden"];
const TIME_MODES: TimeOfDayMode[] = ["auto", "morning", "day", "sunset", "night"];
const SPECIES_OPTIONS: Species[] = ["cloud", "bunny", "cat", "fox", "bear", "star", "ghost", "sprout", "jelly"];
const ACCESSORY_OPTIONS: AccessoryKind[] = ["none", "halo", "bow", "glasses", "headphones", "beret", "crown", "leaf", "scarf", "flower"];
const EYE_OPTIONS: Array<"round" | "sparkle" | "happy" | "sleepy"> = ["round", "sparkle", "happy", "sleepy"];
const COLOR_OPTIONS = ["#8B76F6", "#F7A6C4", "#8EC8F6", "#F4B97A", "#6DC9AC", "#D6B7FF", "#FFE2A6"];

export const SettingsHubPanel: React.FC<SettingsHubPanelProps> = ({
  locale,
  theme,
  palette,
  providers,
  hasReadyProvider,
  appearance,
  onAppearanceChange,
  onThemeChange,
  onPaletteChange,
  onLocaleChange,
  onRefresh,
  onOpenAdvancedSection,
  onNotify,
  initialTab = "companion",
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale);
  const ts = tr.nubi2.settings;
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [previewState, setPreviewState] = useState<Companion3DState>("idle");

  const updateLook = (patch: Partial<NubiAppearancePrefs>) => {
    onAppearanceChange({ ...appearance, ...patch });
  };

  const advancedCards = [
    { id: "overview", icon: <Sparkles size={18} />, label: tr.nav.overview },
    { id: "creator", icon: <Bot size={18} />, label: tr.nav.creator },
    { id: "rooms", icon: <Zap size={18} />, label: tr.nav.rooms },
    { id: "agents", icon: <Cpu size={18} />, label: tr.nav.agents },
    { id: "tasks", icon: <Workflow size={18} />, label: tr.nav.tasks },
    { id: "mcpSkills", icon: <PlugZap size={18} />, label: tr.nav.mcpSkills },
    { id: "workspace", icon: <FolderGit2 size={18} />, label: tr.nav.workspace },
    { id: "terminal", icon: <Terminal size={18} />, label: tr.nav.terminal },
    { id: "browser", icon: <Globe size={18} />, label: tr.nav.browser },
    { id: "automation", icon: <Workflow size={18} />, label: tr.nav.automation },
    { id: "governance", icon: <Shield size={18} />, label: tr.nav.governance },
    { id: "remote", icon: <Wifi size={18} />, label: tr.nav.remote },
  ];

  const previewMeta = tr.nubi2.states[previewState];

  return (
    <section className="nubi2-page" data-testid="settings-hub-panel">
      <header className="nubi2-page-head">
        <div>
          <h2>
            <Palette size={22} aria-hidden="true" />
            {ts.title}
          </h2>
          <p>{ts.subtitle}</p>
        </div>
      </header>

      <div className="nubi2-settings-tabs" role="tablist">
        {(["connection", "companion", "advanced"] as SettingsTab[]).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            data-testid={`settings-tab-${id}`}
            aria-selected={tab === id}
            className={`nubi2-filter-pill ${tab === id ? "is-active" : ""}`}
            onClick={() => setTab(id)}
          >
            {ts.tabs[id]}
          </button>
        ))}
      </div>

      {tab === "connection" && (
        <div className="nubi2-settings-stack">
          {!hasReadyProvider && (
            <QuickConnectCard
              pt={pt}
              providers={providers}
              onConnected={onRefresh}
              onOpenAdvancedProviders={() => {}}
            />
          )}
          <ProvidersPanel
            locale={locale}
            providers={providers}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        </div>
      )}

      {tab === "companion" && (
        <div className="nubi2-showcase-layout" data-testid="companion-showcase">
          <div className="nubi2-showcase-stage">
            <PlushSceneStage
              variant="workspace"
              mood={mapPreviewToPlushMood(previewState)}
              pt={pt}
              caption={previewMeta.label}
            />
            <div className="nubi2-showcase-caption">
              <strong>{previewMeta.label}</strong>
              <span>{previewMeta.desc}</span>
            </div>
          </div>

          <div className="nubi2-showcase-controls">
            <div className="nubi2-panel-card">
              <h3>{ts.showcaseTitle}</h3>
              <p className="nubi2-muted">{ts.showcaseSubtitle}</p>
              <div className="nubi2-state-grid">
                {ALL_STATES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    data-testid={`showcase-state-${st}`}
                    className={`nubi2-state-btn ${previewState === st ? "is-active" : ""}`}
                    onClick={() => setPreviewState(st)}
                  >
                    <strong>{tr.nubi2.states[st].label}</strong>
                    <span>{tr.nubi2.states[st].desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="nubi2-panel-card">
              <h3>{ts.appearanceTitle}</h3>
              <div className="nubi2-cust-group">
                <span className="nubi2-cust-label">{tr.nubi2.customizer.roomLabel}</span>
                <div className="nubi2-chip-row">
                  {ROOM_THEMES.map((rm) => (
                    <button
                      key={rm}
                      type="button"
                      className={`nubi2-mini-chip ${appearance.roomTheme === rm ? "is-active" : ""}`}
                      onClick={() => updateLook({ roomTheme: rm })}
                    >
                      {tr.nubi2.customizer.rooms[rm]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="nubi2-cust-group">
                <span className="nubi2-cust-label">{tr.nubi2.customizer.timeLabel}</span>
                <div className="nubi2-chip-row">
                  {TIME_MODES.map((tm) => (
                    <button
                      key={tm}
                      type="button"
                      className={`nubi2-mini-chip ${appearance.timeOfDay === tm ? "is-active" : ""}`}
                      onClick={() => updateLook({ timeOfDay: tm })}
                    >
                      {tr.nubi2.customizer.times[tm]}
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

              <div className="nubi2-cust-group">
                <span className="nubi2-cust-label">{ts.themePalette}</span>
                <div className="nubi2-chip-row">
                  <button
                    type="button"
                    className={`nubi2-mini-chip ${theme === "light" ? "is-active" : ""}`}
                    onClick={() => onThemeChange("light")}
                  >
                    <Sun size={13} aria-hidden="true" /> {tr.actions.themeLight}
                  </button>
                  <button
                    type="button"
                    className={`nubi2-mini-chip ${theme === "dark" ? "is-active" : ""}`}
                    onClick={() => onThemeChange("dark")}
                  >
                    <Moon size={13} aria-hidden="true" /> {tr.actions.themeDark}
                  </button>
                  {onLocaleChange && (
                    <>
                      <button
                        type="button"
                        className={`nubi2-mini-chip ${locale === "pt-BR" ? "is-active" : ""}`}
                        onClick={() => onLocaleChange("pt-BR")}
                      >
                        PT-BR
                      </button>
                      <button
                        type="button"
                        className={`nubi2-mini-chip ${locale === "en" ? "is-active" : ""}`}
                        onClick={() => onLocaleChange("en")}
                      >
                        English
                      </button>
                    </>
                  )}
                  {(["lavender", "peach", "mint", "berry"] as const).map((pal) => (
                    <button
                      key={pal}
                      type="button"
                      className={`nubi2-mini-chip ${palette === pal ? "is-active" : ""}`}
                      onClick={() => onPaletteChange(pal)}
                    >
                      {tr.palettes[pal]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "advanced" && (
        <div className="nubi2-panel-card">
          <h3>{ts.advancedTitle}</h3>
          <p className="nubi2-muted">{ts.advancedSubtitle}</p>
          <div className="nubi2-advanced-grid">
            {advancedCards.map((card) => (
              <button
                key={card.id}
                type="button"
                className="nubi2-advanced-tile"
                onClick={() => onOpenAdvancedSection(card.id)}
              >
                <span className="nubi2-adv-icon">{card.icon}</span>
                <strong>{card.label}</strong>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
