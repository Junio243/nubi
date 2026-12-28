import React, { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { NubiMascot } from "./NubiMascot";
import type { SystemSnapshot } from "../types/nubi";

export interface DrawerNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

interface StudioDrawerProps {
  open: boolean;
  onClose: () => void;
  pt: boolean;
  slogan: string;
  activeNav: string;
  primaryItems: DrawerNavItem[];
  advancedItems: DrawerNavItem[];
  advancedExpanded: boolean;
  onToggleAdvanced: () => void;
  onSelect: (id: string) => void;
  teamProgressLabel?: string;
  onOpenCreator?: () => void;
  sysSnap?: SystemSnapshot | null;
}

export const StudioDrawer: React.FC<StudioDrawerProps> = ({
  open,
  onClose,
  pt,
  slogan,
  activeNav,
  primaryItems,
  advancedItems,
  advancedExpanded,
  onToggleAdvanced,
  onSelect,
  teamProgressLabel,
  onOpenCreator,
  sysSnap,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  const handleBackdropClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="studio-drawer"
      aria-label={pt ? "Menu do Nubi" : "Nubi Menu"}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={handleBackdropClick}
      data-testid="studio-drawer"
    >
      <div className="studio-drawer-sheet">
        <div className="studio-drawer-head">
          <div className="studio-drawer-brand">
            <NubiMascot size={40} mood="happy" animated={open} label="" />
            <div>
              <strong>Nubi</strong>
              <span>{slogan}</span>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-icon btn-plain"
            onClick={onClose}
            aria-label={pt ? "Fechar menu" : "Close menu"}
            autoFocus
          >
            <X size={16} />
          </button>
        </div>

        <nav className="studio-drawer-nav" aria-label={pt ? "Navegação principal" : "Main navigation"}>
          <div className="studio-drawer-label">{pt ? "Dia a dia" : "Everyday"}</div>
          {primaryItems.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              className={`nav-btn ${activeNav === item.id ? "active" : ""}`}
              aria-current={activeNav === item.id ? "page" : undefined}
              onClick={() => {
                onSelect(item.id);
                onClose();
              }}
            >
              <span className="nav-btn-left">
                {item.icon}
                <span className="nav-btn-text">{item.label}</span>
              </span>
              {item.badge !== undefined && <span className="badge badge-lavender">{item.badge}</span>}
            </button>
          ))}

          {teamProgressLabel && onOpenCreator && (
            <button
              type="button"
              className="btn btn-soft btn-sm"
              data-testid="team-progress"
              onClick={() => {
                onOpenCreator();
                onClose();
              }}
            >
              {teamProgressLabel}
            </button>
          )}

          <button
            type="button"
            data-testid="advanced-toggle"
            className="nav-btn advanced-toggle"
            aria-expanded={advancedExpanded}
            onClick={onToggleAdvanced}
          >
            <span>{pt ? "Avançado" : "Advanced"}</span>
            {advancedExpanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
          </button>

          {advancedExpanded && (
            <div className="studio-drawer-advanced">
              {advancedItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  className={`nav-btn ${activeNav === item.id ? "active" : ""}`}
                  aria-current={activeNav === item.id ? "page" : undefined}
                  onClick={() => {
                    onSelect(item.id);
                    onClose();
                  }}
                >
                  <span className="nav-btn-left">
                    {item.icon}
                    <span className="nav-btn-text">{item.label}</span>
                  </span>
                  {item.badge !== undefined && <span className="badge badge-lavender">{item.badge}</span>}
                </button>
              ))}
            </div>
          )}
        </nav>

        {sysSnap && (
          <div className="studio-drawer-foot">
            <span>
              {sysSnap.osName} ({sysSnap.arch})
            </span>
            <span>
              RAM: <strong>{sysSnap.processMemoryMb} MB</strong>
            </span>
          </div>
        )}
      </div>
    </dialog>
  );
};
