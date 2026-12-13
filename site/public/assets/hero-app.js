// Hero: the real app screen (captured markup and CSS) replayed in a shadow root.
const APP_CSS =
  ':host{ --bg-canvas: #ffffff; --bg-surface: #fafafa; --bg-page: #f7f7f8; --bg-subtle: #f4f4f5; --bg-hover: #ececef; --bg-active: #e4e4e7; --bg-pressed: #d4d4d8; --bg-backdrop: rgba(0, 0, 0, 0.4); --border-subtle: #efefef; --border-default: #e4e4e7; --border-strong: #d4d4d8; --text-primary: #000000; --text-secondary: #52525b; --text-muted: #71717a; --btn-primary-bg: #000000; --btn-primary-hover: #27272a; --btn-primary-text: #ffffff; --accent: #2563eb; --accent-hover: #1d4ed8; --accent-subtle: #eff6ff; --accent-border: #bfdbfe; --warning: #b45309; --warning-strong: #92400e; --warning-icon: #d97706; --warning-bg: #fffbeb; --warning-border: #fcd34d; --danger: #dc2626; --danger-hover: #b91c1c; --danger-bg: #fef2f2; --danger-border: #fecaca; --success: #047857; --success-dot: #10b981; --success-bg: #ecfdf5; --success-border: #a7f3d0; --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.04), 0 6px 18px -4px rgba(0, 0, 0, 0.06); --shadow-card-hover: 0 2px 4px rgba(0, 0, 0, 0.05), 0 12px 26px -6px rgba(0, 0, 0, 0.1); --shadow-avatar: 0 2px 10px rgba(0, 0, 0, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.7); --shadow-toast: 0 4px 12px rgba(0, 0, 0, 0.18), 0 14px 32px -4px rgba(0, 0, 0, 0.3); --shadow-drawer: -8px 0 32px rgba(0, 0, 0, 0.12); --toast-bg: #18181b; --toast-text: #ffffff; --toast-muted: #a1a1aa; --toast-border: rgba(255, 255, 255, 0.1); --toast-action-bg: rgba(255, 255, 255, 0.14); --toast-action-hover: rgba(255, 255, 255, 0.24); --toast-success-bg: rgba(16, 185, 129, 0.2); --toast-success-fg: #34d399; --toast-danger-bg: rgba(239, 68, 68, 0.2); --toast-danger-fg: #f87171; --toast-neutral-bg: rgba(255, 255, 255, 0.14); --toast-neutral-fg: #f4f4f5; --avatar-bg-zinc: #f4f4f5; --avatar-bg-cream: #fef3c7; --avatar-bg-yellow: #fde68a; --avatar-bg-peach: #fed7aa; --avatar-bg-coral: #fecaca; --avatar-bg-pink: #fbcfe8; --avatar-bg-lavender: #e9d5ff; --avatar-bg-violet: #ddd6fe; --avatar-bg-sky: #bfdbfe; --avatar-bg-ice: #bae6fd; --avatar-bg-mint: #a7f3d0; --avatar-bg-green: #bbf7d0; --avatar-bg-lime: #d9f99d; --avatar-bg-silver: #e4e4e7; --avatar-bg-slate: #cbd5e1; --avatar-bg-steel: #94a3b8; --avatar-bg-charcoal: #3f3f46; --avatar-bg-obsidian: #18181b; --avatar-border-subtle: rgba(0, 0, 0, 0.08); --avatar-overlay-scrim: rgba(0, 0, 0, 0.45); --brand-tint-neutral: #f4f4f5; --brand-tint-orange: #fff7f2; --brand-tint-emerald: #f0fdf7; --brand-tint-blue: #eff6ff; --brand-tint-indigo: #eef2ff; --brand-tint-violet: #f5f3ff; --brand-tint-rose: #fff1f2; --brand-tint-teal: #f0fdfa; --brand-tint-amber: #fffbeb; --brand-tint-sky: #f0f9ff; --brand-tint-pink: #fdf2f8; --mono-bg-0: #eef2ff; --mono-fg-0: #3730a3; --mono-bg-1: #ecfdf5; --mono-fg-1: #065f46; --mono-bg-2: #fffbeb; --mono-fg-2: #92400e; --mono-bg-3: #fff1f2; --mono-fg-3: #9f1239; --mono-bg-4: #f0f9ff; --mono-fg-4: #075985; --mono-bg-5: #f5f3ff; --mono-fg-5: #5b21b6; --mono-bg-6: #f0fdfa; --mono-fg-6: #115e59; --mono-bg-7: #fff7ed; --mono-fg-7: #9a3412; --mono-bg-8: #fdf2f8; --mono-fg-8: #9d174d; --mono-bg-9: #f1f5f9; --mono-fg-9: #334155; --shadow-popover: 0 16px 40px -8px rgba(0, 0, 0, 0.22), 0 0 0 1px rgba(0, 0, 0, 0.07); --shadow-thumb: 0 1px 3px rgba(0, 0, 0, 0.14); --radius-xs: 4px; --radius-sm: 6px; --radius-md: 8px; --radius-lg: 12px; --radius-xl: 16px; --radius-full: 9999px; --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; --motion-fast: 120ms cubic-bezier(0.2, 0, 0, 1); --motion-overlay: 150ms cubic-bezier(0.2, 0, 0, 1); --motion-modal: 200ms cubic-bezier(0.22, 1, 0.36, 1); --motion-pane: 160ms cubic-bezier(0.22, 1, 0.36, 1); --modal-panel-width: 840px; --modal-panel-height: min(600px, 88vh); --modal-command-width: 620px; --modal-command-height: min(500px, 82vh); --modal-compact-width: 520px; --modal-compact-height: min(444px, 88vh); }\n*, ::before, ::after{ box-sizing: border-box; }\n.approot{ margin: 0px; padding: 0px; background: var(--bg-canvas); color: var(--text-primary); font-family: var(--font-sans); font-size: 14px; line-height: 1.55; -webkit-font-smoothing: antialiased; }\nbutton, input, select, textarea{ font: inherit; color: inherit; }\n@media (prefers-reduced-motion: reduce){*, ::before, ::after{ transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }}\n._avatar_1wgdd_1{ display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; overflow: hidden; border-radius: var(--radius-full); border: 1px solid var(--avatar-border-subtle); background: var(--bg-subtle); color: var(--text-primary); box-shadow: var(--shadow-avatar); user-select: none; transition: background-color 150ms; }\n._providerIconBox_1wgdd_23{ display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }\n._providerSvg_1wgdd_30{ display: block; width: 100%; height: 100%; }\n._size_sm_1wgdd_52{ width: 34px; height: 34px; font-size: 12.5px; font-weight: 600; }\n._size_sm_1wgdd_52 ._providerIconBox_1wgdd_23{ width: 18px; height: 18px; }\n._size_lg_1wgdd_84{ width: 72px; height: 72px; font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }\n._size_lg_1wgdd_84 ._providerIconBox_1wgdd_23{ width: 36px; height: 36px; }\n._tint_neutral_1wgdd_102{ background: var(--brand-tint-neutral); }\n._tint_emerald_1wgdd_108{ background: var(--brand-tint-emerald); }\n._tint_blue_1wgdd_111{ background: var(--brand-tint-blue); }\n._button_1e6pk_1{ display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid transparent; border-radius: var(--radius-md); font-weight: 500; cursor: pointer; white-space: nowrap; transition: background-color var(--motion-fast),\n    border-color var(--motion-fast),\n    color var(--motion-fast); }\n._button_1e6pk_1:disabled{ opacity: 0.45; cursor: not-allowed; }\n._size_sm_1e6pk_22{ min-height: 28px; padding: 4px 10px; font-size: 13px; }\n._icon_1e6pk_34{ display: inline-flex; align-items: center; flex-shrink: 0; }\n._variant_primary_1e6pk_40{ background: var(--btn-primary-bg); border-color: var(--btn-primary-bg); color: var(--btn-primary-text); }\n._variant_primary_1e6pk_40:hover:not(:disabled){ background: var(--btn-primary-hover); border-color: var(--btn-primary-hover); }\n._variant_secondary_1e6pk_51{ background: var(--bg-canvas); border-color: var(--border-default); color: var(--text-primary); }\n._variant_secondary_1e6pk_51:hover:not(:disabled){ background: var(--bg-hover); }\n._variant_secondary_1e6pk_51:active:not(:disabled){ background: var(--bg-pressed); }\n._variant_ghost_1e6pk_65{ background: transparent; color: var(--text-secondary); }\n._variant_ghost_1e6pk_65:hover:not(:disabled){ background: var(--bg-hover); color: var(--text-primary); }\n._variant_ghost_1e6pk_65:active:not(:disabled){ background: var(--bg-pressed); }\n._variant_danger_1e6pk_79{ background: var(--danger); border-color: var(--danger); color: var(--btn-primary-text); }\n._variant_danger_1e6pk_79:hover:not(:disabled){ background: var(--danger-hover); border-color: var(--danger-hover); }\n@keyframes _popupBackdropIn_11uxv_124{ \n  0% { opacity: 0; }\n  100% { opacity: 1; }\n}\n@keyframes _popupDialogIn_11uxv_124{ \n  0% { opacity: 0; transform: translateY(6px) scale(0.985); }\n  100% { opacity: 1; transform: translateY(0px) scale(1); }\n}\n._base_1up54_1{ margin: 0px; }\n._sectionTitle_1up54_11{ font-size: 14px; font-weight: 600; line-height: 1.4; }\n._tone_primary_1up54_35{ color: var(--text-primary); }\n@keyframes _modalBackdropIn_1s30b_86{ \n  0% { opacity: 0; }\n  100% { opacity: 1; }\n}\n@keyframes _modalDialogIn_1s30b_86{ \n  0% { opacity: 0; transform: translateY(6px) scale(0.985); }\n  100% { opacity: 1; transform: translateY(0px) scale(1); }\n}\n._root_167iw_1{ position: relative; display: inline-flex; align-items: center; padding: 3px; background: var(--bg-subtle); flex-shrink: 0; user-select: none; }\n._rect_167iw_15{ border-radius: 10px; }\n._thumb_167iw_31{ position: absolute; top: 3px; bottom: 3px; left: 0px; background: var(--bg-canvas); box-shadow: var(--shadow-thumb); pointer-events: none; will-change: transform, width; }\n._thumbRect_167iw_46{ border-radius: 7px; }\n._option_167iw_56{ position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 0px; background: transparent; color: var(--text-secondary); font-weight: 500; cursor: pointer; white-space: nowrap; text-align: center; transition: color 180ms; }\n._badge_167iw_73{ display: inline-flex; align-items: center; justify-content: center; padding: 1px 6px; border-radius: var(--radius-full); background: var(--success-bg); color: var(--success); border: 1px solid var(--success-border); font-size: 10px; font-weight: 600; line-height: 1.3; }\n._badgeAccent_167iw_87{ min-width: 17px; padding: 1px 5px; background: var(--accent); color: var(--btn-primary-text); border-color: transparent; font-variant-numeric: tabular-nums; }\n._option_167iw_56:hover:not(:disabled){ color: var(--text-primary); }\n._optionLg_167iw_112{ height: 30px; padding: 0px 12px; font-size: 13px; line-height: 1.2; }\n._optionRect_167iw_123{ border-radius: 7px; }\n._optionActive_167iw_127{ color: var(--text-primary); font-weight: 600; }\n._field_lboo5_1{ display: flex; flex-direction: column; gap: 4px; }\n._control_lboo5_13{ position: relative; }\n._trigger_lboo5_17{ display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 36px; padding: 6px 10px; background: var(--bg-canvas); border: 1px solid var(--border-default); border-radius: var(--radius-md); color: var(--text-primary); font-size: 14px; text-align: left; cursor: pointer; outline: none; transition: background-color var(--motion-fast); }\n._trigger_lboo5_17:hover:not(:disabled){ background: var(--bg-surface); }\n._trigger_lboo5_17:disabled{ opacity: 0.5; cursor: not-allowed; }\n._valueMain_lboo5_50{ display: inline-flex; align-items: center; gap: 8px; min-width: 0px; }\n._valueText_lboo5_63{ overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n._chevron_lboo5_73{ flex-shrink: 0; color: var(--text-muted); transition: transform var(--motion-fast); }\n@keyframes _selectMenuIn_lboo5_151{ \n  0% { opacity: 0; transform: translateY(-4px) scale(0.985); }\n  100% { opacity: 1; transform: translateY(0px) scale(1); }\n}\n._badge_qixi0_1{ display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid var(--avatar-border-subtle); background: var(--bg-subtle); user-select: none; }\n._size_xs_qixi0_11{ width: 18px; height: 18px; border-radius: 5px; font-size: 10px; font-weight: 600; }\n._size_xs_qixi0_11 ._iconBox_qixi0_19{ width: 11px; height: 11px; }\n._size_sm_qixi0_24{ width: 24px; height: 24px; border-radius: var(--radius-sm); font-size: 11px; font-weight: 600; }\n._size_sm_qixi0_24 ._iconBox_qixi0_19{ width: 13px; height: 13px; }\n._iconBox_qixi0_19{ display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }\n._vector_qixi0_70{ display: block; width: 100%; height: 100%; }\n._monogram_qixi0_111{ background: var(--bg-subtle); color: var(--text-secondary); }\n._tint_neutral_qixi0_116{ background: var(--brand-tint-neutral); }\n._toast_qunx1_1{ position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 80; display: inline-flex; align-items: center; gap: 10px; max-width: calc(-32px + 100vw); padding: 10px 10px 10px 12px; background: var(--toast-bg); border: 1px solid var(--toast-border); border-radius: var(--radius-xl); box-shadow: var(--shadow-toast); color: var(--toast-text); font-size: 13px; animation: 200ms cubic-bezier(0.22, 1, 0.36, 1) 0s 1 normal forwards running _toastEnter_qunx1_215; }\n._iconBadge_qunx1_21{ display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: var(--radius-full); flex-shrink: 0; overflow: visible; }\n._tone_success_qunx1_32{ background: var(--toast-success-bg); color: var(--toast-success-fg); }\n._iconAnim_qunx1_47{ --check-opacity-dur: 500ms; --check-rotate-dur: 500ms; --check-rotate-from: 80deg; --check-bob-dur: 500ms; --check-y-amount: 18px; --check-blur-dur: 500ms; --check-blur-from: 8px; --check-path-dur: 500ms; --check-path-delay: 80ms; --check-ease-out: cubic-bezier(0.22, 1, 0.36, 1); --check-ease-bob: cubic-bezier(0.34, 1.35, 0.64, 1); display: inline-flex; align-items: center; justify-content: center; transform-origin: center center; opacity: 0; will-change: transform, opacity, filter; }\n._iconAnim_qunx1_47 svg{ display: block; overflow: visible; }\n._iconAnim_qunx1_47 svg path{ stroke-dasharray: 20; stroke-dashoffset: 20; }\n._iconAnim_qunx1_47[data-state="in"]{ animation: _checkFade_qunx1_215 var(--check-opacity-dur) var(--check-ease-out) forwards,\n    _checkRotate_qunx1_215 var(--check-rotate-dur) var(--check-ease-out) forwards,\n    _checkBlur_qunx1_215 var(--check-blur-dur) var(--check-ease-out) forwards,\n    _checkBob_qunx1_215 var(--check-bob-dur) var(--check-ease-bob) forwards; }\n._iconAnim_qunx1_47[data-state="in"] svg path{ animation: _checkDraw_qunx1_215 var(--check-path-dur) var(--check-ease-out)\n    var(--check-path-delay) forwards; }\n._message_qunx1_91{ font-weight: 500; line-height: 1.4; }\n._dismissButton_qunx1_119{ display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 26px; height: 26px; padding: 0px; border: 0px; border-radius: var(--radius-md); background: transparent; color: var(--toast-muted); cursor: pointer; transition: background-color var(--motion-fast),\n    color var(--motion-fast); }\n._dismissButton_qunx1_119:hover{ background: var(--toast-action-bg); color: var(--toast-text); }\n@keyframes _toastEnter_qunx1_215{ \n  0% { opacity: 0; transform: translate(-50%, 10px) scale(0.97); }\n  100% { opacity: 1; transform: translate(-50%, 0px) scale(1); }\n}\n@keyframes _checkFade_qunx1_215{ \n  0% { opacity: 0; }\n  100% { opacity: 1; }\n}\n@keyframes _checkRotate_qunx1_215{ \n  0% { transform: rotate(var(--check-rotate-from)); }\n  100% { transform: rotate(0deg); }\n}\n@keyframes _checkBlur_qunx1_215{ \n  0% { filter: blur(var(--check-blur-from)); }\n  100% { filter: blur(0px); }\n}\n@keyframes _checkBob_qunx1_215{ \n  0% { translate: 0 var(--check-y-amount); }\n  100% { translate: 0px; }\n}\n@keyframes _checkDraw_qunx1_215{ \n  100% { stroke-dashoffset: 0; }\n}\n@container app (max-width: 767px){._toast_qunx1_1{ bottom: calc(72px + env(safe-area-inset-bottom)); }}\n@media (prefers-reduced-motion: reduce){._toast_qunx1_1{ animation: auto ease 0s 1 normal none running none; }\n._iconAnim_qunx1_47{ animation: auto ease 0s 1 normal none running none; opacity: 1; }\n._iconAnim_qunx1_47 svg path{ animation: auto ease 0s 1 normal none running none; stroke-dashoffset: 0; }}\n._box_1f894_1{ display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 28px 16px; border: 1px solid var(--border-default); border-radius: var(--radius-lg); background: var(--bg-surface); text-align: center; }\n._title_1f894_13{ margin: 0px; font-size: 14px; font-weight: 500; color: var(--text-primary); }\n._tag_wuu86_1{ display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border: 1px solid transparent; border-radius: var(--radius-sm); font-size: 12px; font-weight: 500; line-height: 1.4; white-space: nowrap; }\n._pill_wuu86_14{ gap: 6px; padding: 2px 10px; border-radius: var(--radius-full); }\n._icon_wuu86_20{ display: inline-flex; align-items: center; flex-shrink: 0; }\n._tone_success_wuu86_32{ background: var(--success-bg); border-color: var(--success-border); color: var(--success); }\n._tone_warning_wuu86_44{ background: var(--warning-bg); border-color: var(--warning-border); color: var(--warning); }\n._tone_danger_wuu86_50{ background: var(--danger-bg); border-color: var(--danger-border); color: var(--danger); }\n._banner_3bep9_1{ display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; background: var(--warning-bg); border: 1px solid var(--warning-border); border-radius: var(--radius-lg); color: var(--warning); font-size: 13px; }\n._body_3bep9_20{ display: flex; align-items: center; gap: 8px; min-width: 0px; }\n._icon_3bep9_27{ color: var(--warning-icon); flex-shrink: 0; }\n._message_3bep9_32{ line-height: 1.45; }\n._action_3bep9_36{ flex-shrink: 0; }\n@keyframes _backdropIn_176x8_575{ \n  0% { opacity: 0; }\n  100% { opacity: 1; }\n}\n@keyframes _drawerIn_176x8_575{ \n  0% { transform: translateX(100%); }\n  100% { transform: translateX(0px); }\n}\n._field_9hch7_1{ display: flex; flex-direction: column; gap: 4px; }\n._control_9hch7_13{ display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0px 10px; background: var(--bg-canvas); border: 1px solid var(--border-default); border-radius: var(--radius-md); }\n._prefix_9hch7_28{ display: inline-flex; color: var(--text-muted); flex-shrink: 0; }\n._input_9hch7_34{ width: 100%; min-width: 0px; border: 0px; padding: 6px 0px; background: transparent; color: var(--text-primary); outline: none; }\n._input_9hch7_34::placeholder{ color: var(--text-muted); }\n._input_9hch7_34:disabled{ opacity: 0.5; cursor: not-allowed; }\n@keyframes _matrix-pulse_16lnd_37{ \n  0%, 45%, 100% { background-color: var(--matrix-base); }\n  15% { background-color: var(--matrix-active); }\n}\n@keyframes _settingsPaneFade_11m1z_184{ \n  0% { opacity: 0; transform: translateY(4px); }\n  100% { opacity: 1; transform: translateY(0px); }\n}\n._page_lfobe_1{ max-width: 1040px; margin: 0px auto; padding: 20px 16px 40px; display: flex; flex-direction: column; gap: 24px; }\n._section_lfobe_10{ display: flex; flex-direction: column; gap: 10px; }\n._sectionHeader_lfobe_16{ display: flex; align-items: center; justify-content: space-between; gap: 8px; }\n._sectionTitleGroup_lfobe_23{ display: inline-flex; align-items: center; gap: 8px; }\n._approvalCountPill_lfobe_29{ display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0px 6px; border-radius: var(--radius-full); background: var(--btn-primary-bg); color: var(--btn-primary-text); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }\n._approvalPanel_lfobe_44{ display: flex; flex-direction: column; border: 1px solid var(--border-default); border-radius: var(--radius-xl); background: var(--bg-canvas); box-shadow: var(--shadow-card); overflow: hidden; }\n._approvalRow_lfobe_54{ display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; background: var(--bg-canvas); transition: background-color var(--motion-fast); }\n._approvalRow_lfobe_54 + ._approvalRow_lfobe_54{ border-top: 1px solid var(--border-subtle); }\n._approvalRow_lfobe_54:hover{ background: var(--bg-surface); }\n._approvalRowMain_lfobe_72{ flex: 1 1 0%; min-width: 0px; display: flex; align-items: center; gap: 12px; padding: 0px; border: 0px; background: transparent; text-align: left; cursor: pointer; }\n._approvalAvatarWrap_lfobe_85{ position: relative; display: inline-flex; flex-shrink: 0; }\n._approvalDot_lfobe_91{ position: absolute; right: -1px; bottom: -1px; width: 9px; height: 9px; border: 1.5px solid var(--bg-canvas); border-radius: var(--radius-full); }\n._approvalDotWarning_lfobe_101{ background: var(--warning-icon); }\n._approvalDotDanger_lfobe_105{ background: var(--danger); }\n._approvalText_lfobe_109{ display: flex; flex-direction: column; gap: 3px; min-width: 0px; }\n._approvalTitleLine_lfobe_116{ display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0px; }\n._approvalAgent_lfobe_124{ font-size: 13px; font-weight: 600; color: var(--text-primary); }\n._approvalKind_lfobe_130{ display: inline-flex; align-items: center; padding: 1px 7px; border-radius: var(--radius-full); border: 1px solid var(--border-default); background: var(--bg-subtle); color: var(--text-secondary); font-size: 11px; font-weight: 500; line-height: 1.4; white-space: nowrap; }\n._approvalKindSend_lfobe_144{ background: var(--warning-bg); border-color: var(--warning-border); color: var(--warning); }\n._approvalKindCode_lfobe_150{ background: var(--accent-subtle); border-color: var(--accent-border); color: var(--accent); }\n._approvalHeadlineWrap_lfobe_162{ display: inline-flex; align-items: center; gap: 6px; min-width: 0px; }\n._approvalHeadline_lfobe_162{ font-size: 13px; font-weight: 500; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n._approvalSub_lfobe_178{ font-family: var(--font-mono); font-size: 11px; font-variant-numeric: tabular-nums; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n._approvalRowActions_lfobe_188{ display: flex; align-items: center; gap: 6px; flex-shrink: 0; }\n@container app (max-width: 639px){._approvalRow_lfobe_54{ flex-direction: column; align-items: stretch; gap: 10px; }\n._approvalRowActions_lfobe_188{ padding-left: 18px; }}\n._quarantineLink_lfobe_231{ display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border: 1px solid var(--warning-border); border-radius: var(--radius-lg); background: var(--warning-bg); color: var(--warning); cursor: pointer; }\n._grid_lfobe_243{ display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }\n._card_lfobe_249{ display: flex; flex-direction: column; border: 1px solid var(--border-default); border-radius: var(--radius-xl); background: var(--bg-canvas); box-shadow: var(--shadow-card); overflow: hidden; transition: transform var(--motion-overlay),\n    box-shadow var(--motion-overlay),\n    border-color var(--motion-fast); }\n._card_lfobe_249:hover{ transform: translateY(-3px); box-shadow: var(--shadow-card-hover); border-color: var(--border-strong); }\n._cardUpper_lfobe_269{ position: relative; flex: 1 1 0%; display: flex; flex-direction: column; padding: 20px; }\n._cardUpperWithAction_lfobe_277{ padding-bottom: 16px; }\n._cardHeader_lfobe_281{ display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; padding-bottom: 16px; }\n._cardTitleBlock_lfobe_290{ display: flex; flex-direction: column; align-items: center; gap: 6px; width: 100%; min-width: 0px; }\n._cardMainButton_lfobe_299{ max-width: 100%; padding: 0px; border: 0px; background: transparent; color: var(--text-primary); font-size: 15px; font-weight: 600; line-height: 1.3; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n._cardMainButton_lfobe_299::after{ content: ""; position: absolute; inset: 0px; }\n._statusDot_lfobe_320{ width: 6px; height: 6px; border-radius: var(--radius-full); }\n._statusDotSuccess_lfobe_326{ background: var(--success-dot); }\n._statusDotDanger_lfobe_330{ background: var(--danger); }\n._cardInfo_lfobe_334{ margin-top: auto; padding-top: 14px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 10px; width: 100%; }\n._addressRow_lfobe_344{ display: flex; align-items: center; gap: 6px; min-width: 0px; }\n._primaryAddress_lfobe_351{ font-family: var(--font-mono); font-size: 11px; line-height: 1.4; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0px; flex: 1 1 0%; }\n._moreAddresses_lfobe_369{ position: relative; z-index: 1; flex-shrink: 0; padding: 2px 6px; border: 0px; border-radius: var(--radius-sm); background: var(--bg-subtle); color: var(--text-secondary); font-family: var(--font-mono); font-size: 11px; font-variant-numeric: tabular-nums; line-height: 1.4; cursor: pointer; transition: background-color var(--motion-fast); }\n._moreAddresses_lfobe_369:hover{ background: var(--bg-active); }\n._activityBox_lfobe_390{ display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface); min-width: 0px; }\n._activityAction_lfobe_401{ font-size: 12px; font-weight: 500; line-height: 1.4; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n._activityTime_lfobe_416{ font-family: var(--font-mono); font-size: 11px; font-variant-numeric: tabular-nums; line-height: 1.4; color: var(--text-muted); }\n._cardActions_lfobe_424{ padding: 0px 20px 16px; }\n._resumeButton_lfobe_428{ width: 100%; border-radius: var(--radius-lg); border-color: var(--border-strong); font-size: 12px; }\n._resumeButton_lfobe_428:hover:not(:disabled){ background: var(--btn-primary-bg); border-color: var(--btn-primary-bg); color: var(--btn-primary-text); }\n._revokedSection_lfobe_508{ display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }\n@media (prefers-reduced-motion: reduce){._card_lfobe_249, ._card_lfobe_249:hover{ transition: none; transform: none; }}\n._page_1o07x_1{ display: flex; flex-direction: column; height: calc(100% - 50px - env(safe-area-inset-top)); background: var(--bg-canvas); }\n._toolbar_1o07x_8{ display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 16px; border-bottom: 1px solid var(--border-default); background: var(--bg-canvas); flex-shrink: 0; }\n._filters_1o07x_20{ display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }\n._panes_1o07x_27{ flex: 1 1 0%; min-height: 0px; display: grid; grid-template-columns: minmax(300px, 370px) 1fr; }\n._listPane_1o07x_34{ border-right: 1px solid var(--border-default); background: var(--bg-surface); overflow-y: auto; display: flex; flex-direction: column; }\n._detailPane_1o07x_42{ min-width: 0px; min-height: 0px; display: flex; flex-direction: column; background: var(--bg-canvas); overflow: hidden; }\n._emptyDetail_1o07x_51{ flex: 1 1 0%; display: flex; align-items: center; justify-content: center; padding: 24px; }\n._mailRow_1o07x_63{ display: flex; align-items: flex-start; gap: 10px; padding: 11px 14px 11px 10px; border-top: 0px; border-right: 0px; border-left: 0px; border-image: none; border-bottom: 1px solid var(--border-subtle); background: var(--bg-surface); text-align: left; cursor: pointer; transition: background var(--motion-fast); }\n._mailRowUnread_1o07x_76{ background: var(--bg-canvas); }\n._mailRow_1o07x_63:hover{ background: var(--bg-hover); }\n._unreadDot_1o07x_90{ width: 6px; height: 6px; margin-top: 11px; border-radius: var(--radius-full); background: transparent; flex-shrink: 0; }\n._unreadDotVisible_1o07x_99{ background: var(--accent); }\n._rowIcon_1o07x_103{ margin-top: 2px; }\n._rowBody_1o07x_107{ flex: 1 1 0%; min-width: 0px; display: flex; flex-direction: column; gap: 3px; }\n._rowTop_1o07x_115{ display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }\n._rowSender_1o07x_122{ font-size: 12.5px; font-weight: 500; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n._rowSenderUnread_1o07x_131{ font-weight: 600; color: var(--text-primary); }\n._rowTime_1o07x_136{ font-size: 11px; font-family: var(--font-mono); color: var(--text-muted); font-variant-numeric: tabular-nums; flex-shrink: 0; }\n._rowTimeUnread_1o07x_144{ color: var(--accent); font-weight: 600; }\n._rowSubject_1o07x_149{ font-size: 13px; font-weight: 400; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n._rowSubjectUnread_1o07x_158{ font-weight: 600; }\n._rowTags_1o07x_162{ display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 1px; }\n._rowAddress_1o07x_170{ font-size: 11px; font-family: var(--font-mono); color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px; }\n._rowKind_1o07x_180{ font-size: 11px; color: var(--text-muted); padding: 0px 5px; border-radius: var(--radius-xs); background: var(--bg-subtle); }\n._rowAttachIcon_1o07x_188{ color: var(--text-muted); flex-shrink: 0; }\n@keyframes _paneEnter_1o07x_860{ \n  0% { opacity: 0; transform: translateY(3px); }\n  100% { opacity: 1; transform: translateY(0px); }\n}\n@keyframes _menuIn_1o07x_860{ \n  0% { opacity: 0; transform: translateY(-4px) scale(0.98); }\n  100% { opacity: 1; transform: translateY(0px) scale(1); }\n}\n@container app (max-width: 767px){._page_1o07x_1{ height: auto; min-height: calc(100% - 50px - env(safe-area-inset-top)); }\n._panes_1o07x_27{ grid-template-columns: 1fr; }\n._listPane_1o07x_34{ border-right: 0px; }\n._detailPane_1o07x_42{ display: none; }}\n._badge_1tog6_1{ display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0px 5px; border-radius: var(--radius-full); background: var(--accent); color: var(--btn-primary-text); font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; line-height: 1; }\n._shell_wjptk_1{ min-height: 100%; display: flex; flex-direction: column; background: var(--bg-canvas); }\n._topBar_wjptk_11{ height: calc(50px + env(safe-area-inset-top)); padding: env(safe-area-inset-top) max(16px, env(safe-area-inset-right)) 0\n    max(16px, env(safe-area-inset-left)); display: flex; align-items: center; justify-content: space-between; gap: 12px; background: var(--bg-surface); border-bottom: 1px solid var(--border-default); }\n._left_wjptk_23, ._right_wjptk_24, ._pcNav_wjptk_25{ display: flex; align-items: center; gap: 6px; }\n._logo_wjptk_31{ display: inline-flex; align-items: center; gap: 7px; padding: 4px 8px; border: 0px; border-radius: var(--radius-md); background: transparent; color: var(--text-primary); font-size: 15px; font-weight: 600; letter-spacing: -0.015em; cursor: pointer; }\n._logoIcon_wjptk_46{ display: block; width: 22px; height: 22px; flex-shrink: 0; }\n._navBtn_wjptk_53, ._iconBtn_wjptk_54{ display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; padding: 4px 10px; border: 0px; border-radius: var(--radius-md); background: transparent; color: var(--text-secondary); font-size: 13px; font-weight: 500; cursor: pointer; transition: background-color var(--motion-fast),\n    color var(--motion-fast); }\n._iconBtn_wjptk_54{ width: 32px; padding: 0px; }\n._navBtn_wjptk_53:hover, ._iconBtn_wjptk_54:hover{ background: var(--bg-hover); color: var(--text-primary); }\n._navActive_wjptk_84, ._navActive_wjptk_84:hover{ background: var(--bg-active); color: var(--text-primary); }\n._warnings_wjptk_90{ display: flex; flex-direction: column; gap: 6px; padding: 8px 16px; background: var(--warning-bg); border-bottom: 1px solid var(--warning-border); }\n._main_wjptk_99{ flex: 1 1 0%; min-width: 0px; }\n._mainHome_wjptk_104{ background: var(--bg-page); }\n._mobileTabs_wjptk_108{ display: none; }\n@container app (max-width: 767px){._pcNav_wjptk_25, ._pcOnly_wjptk_114{ display: none; }\n._main_wjptk_99{ padding-bottom: calc(60px + env(safe-area-inset-bottom)); }\n._mobileTabs_wjptk_108{ position: fixed; inset: auto 0px 0px; z-index: 30; display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; padding: 6px max(8px, env(safe-area-inset-right))\n      calc(6px + env(safe-area-inset-bottom))\n      max(8px, env(safe-area-inset-left)); background: var(--bg-surface); border-top: 1px solid var(--border-default); }\n._mobileThumb_wjptk_138{ position: absolute; top: 6px; bottom: calc(6px + env(safe-area-inset-bottom)); left: max(8px, env(safe-area-inset-left)); width: calc(\n      (\n          100% - max(8px, env(safe-area-inset-left)) -\n            max(8px, env(safe-area-inset-right)) - 8px\n        ) /\n        3\n    ); border-radius: var(--radius-md); background: var(--bg-active); pointer-events: none; transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1); }\n._thumbAtHome_wjptk_156{ transform: translateX(0px); }\n._thumbAtMail_wjptk_160{ transform: translateX(calc(100% + 4px)); }\n._mobileTab_wjptk_108{ position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 40px; border: 0px; border-radius: var(--radius-md); background: transparent; color: var(--text-secondary); font-size: 12px; font-weight: 500; cursor: pointer; transition: background-color var(--motion-fast),\n      color var(--motion-fast); }\n._mobileTabActive_wjptk_188{ color: var(--text-primary); }\n@media (hover: hover){._mobileTab_wjptk_108:hover:not(._mobileTabActive_wjptk_188){ background: var(--bg-hover); color: var(--text-primary); }}}';
const EXTRA_CSS =
  "\n:host{display:block;position:absolute;inset:0;overflow:hidden}\n.approot{position:absolute;left:0;top:0;transform-origin:0 0;container:app/inline-size;overflow:hidden;background:var(--bg-canvas);color:var(--text-primary);font-family:var(--font-sans);font-size:14px;line-height:1.5;transition:opacity .5s;-webkit-font-smoothing:antialiased}\n.approot.fade{opacity:0}\n.scene{position:absolute;inset:0;transition:opacity .3s}\n.scene.off{opacity:0;visibility:hidden}\n._shell_wjptk_1{min-height:100%!important;height:100%}\nbutton{cursor:default}\n.cur{position:absolute;left:0;top:0;z-index:300;opacity:0;pointer-events:none;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}\n.cur path{transition:transform .15s;transform-origin:5px 3px}\n.cur.dn path{transform:scale(.82)}\n.rip{position:absolute;left:-16px;top:-16px;width:32px;height:32px;border-radius:50%;background:rgba(37,99,235,.28);opacity:0;z-index:299;pointer-events:none}\n.rip.go{animation:rip .6s ease-out}\n@keyframes rip{0%{opacity:1;scale:.3}100%{opacity:0;scale:1.7}}\n.rowin{animation:rowin .8s cubic-bezier(.2,.7,.2,1)}\n@keyframes rowin{0%{opacity:0;transform:translateY(-10px);background:var(--accent-subtle)}40%{opacity:1;transform:none;background:var(--accent-subtle)}100%{}}\n.flash{animation:flash 1.6s ease-out}\n@keyframes flash{0%{background:var(--accent-subtle);box-shadow:0 0 0 2px var(--accent-border)}100%{}}\n.gone{max-height:0!important;opacity:0;padding-top:0!important;padding-bottom:0!important;overflow:hidden;transition:max-height .45s cubic-bezier(.4,0,.2,1),opacity .3s,padding .45s}\n.prs{transform:scale(.95);filter:brightness(.88)}\n._toast_qunx1_1.out{opacity:0;transition:opacity .3s}\n";
const HOME_HTML =
  '<div class="_shell_wjptk_1"><header class="_topBar_wjptk_11"><div class="_left_wjptk_23"><button type="button" class="_logo_wjptk_31"><img alt="" width="22" height="22" class="_logoIcon_wjptk_46" src="/logo.png"><span>1LetterBox</span></button><nav class="_pcNav_wjptk_25" aria-label="Primary"><button type="button" class="_navBtn_wjptk_53 _navActive_wjptk_84"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-house lucide-home" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"></path><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg><span>ホーム</span><span class="_badge_1tog6_1">3</span></button><button type="button" class="_navBtn_wjptk_53"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-mail" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path><rect x="2" y="4" width="20" height="16" rx="2"></rect></svg><span>メール</span><span class="_badge_1tog6_1">1</span></button></nav></div><div class="_right_wjptk_24"><button type="button" aria-label="検索" class="_iconBtn_wjptk_54"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-search" aria-hidden="true"><path d="m21 21-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle></svg></button><button type="button" aria-label="設定" class="_iconBtn_wjptk_54 _pcOnly_wjptk_114"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-settings" aria-hidden="true"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></header><div class="_warnings_wjptk_90"><div role="alert" class="_banner_3bep9_1"><div class="_body_3bep9_20"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert _icon_3bep9_27" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg><span class="_message_3bep9_32">Muse-Devは止まっています</span></div><div class="_action_3bep9_36"><button type="button" class="_button_1e6pk_1 _variant_secondary_1e6pk_51 _size_sm_1e6pk_22">確かめる</button></div></div></div><main class="_main_wjptk_99 _mainHome_wjptk_104"><div class="_page_lfobe_1"><section class="_section_lfobe_10"><div class="_sectionHeader_lfobe_16"><div class="_sectionTitleGroup_lfobe_23"><h2 class="_base_1up54_1 _sectionTitle_1up54_11 _tone_primary_1up54_35">承認リクエスト</h2><span class="_approvalCountPill_lfobe_29">3</span></div></div><div class="_approvalPanel_lfobe_44"><div class="_approvalRow_lfobe_54"><button type="button" class="_approvalRowMain_lfobe_72"><span class="_approvalAvatarWrap_lfobe_85"><div aria-hidden="true" class="_avatar_1wgdd_1 _size_sm_1wgdd_52 _tint_blue_1wgdd_111"><span class="_providerIconBox_1wgdd_23"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_providerSvg_1wgdd_30"><path d="M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z" fill="url(#_r_5_-g0)"></path><defs><linearGradient id="_r_5_-g0" gradientUnits="userSpaceOnUse" x1="31.979" y1="26.171" x2="5.981" y2="-3.014"><stop offset=".255" stop-color="#0082FB"></stop><stop offset=".697" stop-color="#0064E0"></stop><stop offset="1" stop-color="#0040DC"></stop></linearGradient></defs></svg></span></div><span class="_approvalDot_lfobe_91 _approvalDotWarning_lfobe_101" aria-hidden="true"></span></span><div class="_approvalText_lfobe_109"><div class="_approvalTitleLine_lfobe_116"><span class="_approvalAgent_lfobe_124">Muse-Main</span><span class="_approvalKind_lfobe_130 _approvalKindCode_lfobe_150">認証コード</span><span class="_approvalHeadlineWrap_lfobe_162"><span aria-hidden="true" class="_badge_qixi0_1 _size_xs_qixi0_11 _tint_neutral_qixi0_116"><span class="_iconBox_qixi0_19"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_vector_qixi0_70"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" fill="#181717"></path></svg></span></span><span class="_approvalHeadline_lfobe_162">GitHub の認証コード</span></span></div><span class="_approvalSub_lfobe_178">github-a8f2@agent.example.com · 2分前 · 残り 7:53</span></div></button><div class="_approvalRowActions_lfobe_188"><button type="button" class="_button_1e6pk_1 _variant_secondary_1e6pk_51 _size_sm_1e6pk_22">拒否する</button><button type="button" class="_button_1e6pk_1 _variant_primary_1e6pk_40 _size_sm_1e6pk_22">承認する</button></div></div><div class="_approvalRow_lfobe_54"><button type="button" class="_approvalRowMain_lfobe_72"><span class="_approvalAvatarWrap_lfobe_85"><div aria-hidden="true" class="_avatar_1wgdd_1 _size_sm_1wgdd_52 _tint_blue_1wgdd_111"><span class="_providerIconBox_1wgdd_23"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_providerSvg_1wgdd_30"><path d="M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z" fill="url(#_r_7_-g0)"></path><defs><linearGradient id="_r_7_-g0" gradientUnits="userSpaceOnUse" x1="31.979" y1="26.171" x2="5.981" y2="-3.014"><stop offset=".255" stop-color="#0082FB"></stop><stop offset=".697" stop-color="#0064E0"></stop><stop offset="1" stop-color="#0040DC"></stop></linearGradient></defs></svg></span></div><span class="_approvalDot_lfobe_91 _approvalDotDanger_lfobe_105" aria-hidden="true"></span></span><div class="_approvalText_lfobe_109"><div class="_approvalTitleLine_lfobe_116"><span class="_approvalAgent_lfobe_124">Muse-Main</span><span class="_approvalKind_lfobe_130 _approvalKindCode_lfobe_150">認証コード</span><span class="_approvalHeadlineWrap_lfobe_162"><span aria-hidden="true" class="_badge_qixi0_1 _size_xs_qixi0_11 _monogram_qixi0_111"><span>U</span></span><span class="_approvalHeadline_lfobe_162">unknown-shop.example の認証コード</span></span></div><span class="_approvalSub_lfobe_178">shop-9c1d@agent.example.com · 6分前 · 残り 3:53</span></div></button><div class="_approvalRowActions_lfobe_188"><button type="button" class="_button_1e6pk_1 _variant_secondary_1e6pk_51 _size_sm_1e6pk_22">拒否する</button><button type="button" class="_button_1e6pk_1 _variant_danger_1e6pk_79 _size_sm_1e6pk_22">確認する</button></div></div><div class="_approvalRow_lfobe_54"><button type="button" class="_approvalRowMain_lfobe_72"><span class="_approvalAvatarWrap_lfobe_85"><div aria-hidden="true" class="_avatar_1wgdd_1 _size_sm_1wgdd_52 _tint_blue_1wgdd_111"><span class="_providerIconBox_1wgdd_23"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_providerSvg_1wgdd_30"><path d="M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z" fill="url(#_r_8_-g0)"></path><defs><linearGradient id="_r_8_-g0" gradientUnits="userSpaceOnUse" x1="31.979" y1="26.171" x2="5.981" y2="-3.014"><stop offset=".255" stop-color="#0082FB"></stop><stop offset=".697" stop-color="#0064E0"></stop><stop offset="1" stop-color="#0040DC"></stop></linearGradient></defs></svg></span></div><span class="_approvalDot_lfobe_91 _approvalDotWarning_lfobe_101" aria-hidden="true"></span></span><div class="_approvalText_lfobe_109"><div class="_approvalTitleLine_lfobe_116"><span class="_approvalAgent_lfobe_124">Muse-Main</span><span class="_approvalKind_lfobe_130 _approvalKindSend_lfobe_144">メール送信</span><span class="_approvalHeadlineWrap_lfobe_162"><span class="_approvalHeadline_lfobe_162">「Schedule confirmation for Friday」を送信</span></span></div><span class="_approvalSub_lfobe_178">partner@outside.example · 3時間前 · 残り 20:59:53</span></div></button><div class="_approvalRowActions_lfobe_188"><button type="button" class="_button_1e6pk_1 _variant_secondary_1e6pk_51 _size_sm_1e6pk_22">拒否する</button><button type="button" class="_button_1e6pk_1 _variant_primary_1e6pk_40 _size_sm_1e6pk_22">承認する</button></div></div></div><button type="button" class="_quarantineLink_lfobe_231"><span class="_tag_wuu86_1 _tone_warning_wuu86_44"><span class="_icon_wuu86_20" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg></span><span>隔離メールが1件あります</span></span><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-right" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg></button></section><section class="_section_lfobe_10"><div class="_sectionHeader_lfobe_16"><h2 class="_base_1up54_1 _sectionTitle_1up54_11 _tone_primary_1up54_35">エージェント</h2><button type="button" class="_button_1e6pk_1 _variant_primary_1e6pk_40 _size_sm_1e6pk_22"><span class="_icon_1e6pk_34" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-plus" aria-hidden="true"><path d="M5 12h14"></path><path d="M12 5v14"></path></svg></span>エージェントを登録</button></div><div class="_grid_lfobe_243"><article class="_card_lfobe_249"><div class="_cardUpper_lfobe_269 _cardUpperWithAction_lfobe_277"><div class="_cardHeader_lfobe_281"><div aria-hidden="true" class="_avatar_1wgdd_1 _size_lg_1wgdd_84 _tint_blue_1wgdd_111"><span class="_providerIconBox_1wgdd_23"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_providerSvg_1wgdd_30"><path d="M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z" fill="url(#_r_9_-g0)"></path><defs><linearGradient id="_r_9_-g0" gradientUnits="userSpaceOnUse" x1="31.979" y1="26.171" x2="5.981" y2="-3.014"><stop offset=".255" stop-color="#0082FB"></stop><stop offset=".697" stop-color="#0064E0"></stop><stop offset="1" stop-color="#0040DC"></stop></linearGradient></defs></svg></span></div><div class="_cardTitleBlock_lfobe_290"><button type="button" class="_cardMainButton_lfobe_299">Muse-Dev</button><span class="_tag_wuu86_1 _tone_danger_wuu86_50 _pill_wuu86_14"><span class="_icon_wuu86_20" aria-hidden="true"><span class="_statusDot_lfobe_320 _statusDotDanger_lfobe_330"></span></span><span>停止中</span></span></div></div><div class="_cardInfo_lfobe_334"><div class="_addressRow_lfobe_344"><span class="_primaryAddress_lfobe_351">dev-4b7e@agent.example.com</span><button type="button" class="_moreAddresses_lfobe_369" aria-label="他1件のアドレスを表示">+1</button></div><div class="_activityBox_lfobe_390"><span class="_activityAction_lfobe_401">最終利用</span><span class="_activityTime_lfobe_416">2時間前</span></div></div></div><div class="_cardActions_lfobe_424"><button type="button" class="_button_1e6pk_1 _variant_secondary_1e6pk_51 _size_sm_1e6pk_22 _resumeButton_lfobe_428"><span class="_icon_1e6pk_34" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-play" aria-hidden="true"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"></path></svg></span>再開する</button></div></article><article class="_card_lfobe_249"><div class="_cardUpper_lfobe_269"><div class="_cardHeader_lfobe_281"><div aria-hidden="true" class="_avatar_1wgdd_1 _size_lg_1wgdd_84 _tint_blue_1wgdd_111"><span class="_providerIconBox_1wgdd_23"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_providerSvg_1wgdd_30"><path d="M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z" fill="url(#_r_a_-g0)"></path><defs><linearGradient id="_r_a_-g0" gradientUnits="userSpaceOnUse" x1="31.979" y1="26.171" x2="5.981" y2="-3.014"><stop offset=".255" stop-color="#0082FB"></stop><stop offset=".697" stop-color="#0064E0"></stop><stop offset="1" stop-color="#0040DC"></stop></linearGradient></defs></svg></span></div><div class="_cardTitleBlock_lfobe_290"><button type="button" class="_cardMainButton_lfobe_299">Muse-Main</button><span class="_tag_wuu86_1 _tone_success_wuu86_32 _pill_wuu86_14"><span class="_icon_wuu86_20" aria-hidden="true"><span class="_statusDot_lfobe_320 _statusDotSuccess_lfobe_326"></span></span><span>稼働中</span></span></div></div><div class="_cardInfo_lfobe_334"><div class="_addressRow_lfobe_344"><span class="_primaryAddress_lfobe_351">shop-9c1d@agent.example.com</span><button type="button" class="_moreAddresses_lfobe_369" aria-label="他1件のアドレスを表示">+1</button></div><div class="_activityBox_lfobe_390"><span class="_activityAction_lfobe_401">認証コードを取得</span><span class="_activityTime_lfobe_416">5分前</span></div></div></div></article></div><div class="_revokedSection_lfobe_508"><button type="button" class="_button_1e6pk_1 _variant_ghost_1e6pk_65 _size_sm_1e6pk_22">接続解除済み（1）</button></div></section></div></main><nav class="_mobileTabs_wjptk_108" aria-label="Mobile navigation"><span aria-hidden="true" class="_mobileThumb_wjptk_138 _thumbAtHome_wjptk_156"></span><button type="button" aria-current="page" class="_mobileTab_wjptk_108 _mobileTabActive_wjptk_188"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-house lucide-home" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"></path><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg><span>ホーム</span><span class="_badge_1tog6_1">3</span></button><button type="button" class="_mobileTab_wjptk_108"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-mail" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path><rect x="2" y="4" width="20" height="16" rx="2"></rect></svg><span>メール</span><span class="_badge_1tog6_1">1</span></button><button type="button" class="_mobileTab_wjptk_108"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-settings" aria-hidden="true"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"></path><circle cx="12" cy="12" r="3"></circle></svg><span>設定</span></button></nav></div>';
const MAIL_HTML =
  '<div class="_shell_wjptk_1"><header class="_topBar_wjptk_11"><div class="_left_wjptk_23"><button type="button" class="_logo_wjptk_31"><img alt="" width="22" height="22" class="_logoIcon_wjptk_46" src="/logo.png"><span>1LetterBox</span></button><nav class="_pcNav_wjptk_25" aria-label="Primary"><button type="button" class="_navBtn_wjptk_53"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-house lucide-home" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"></path><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg><span>ホーム</span><span class="_badge_1tog6_1">2</span></button><button type="button" class="_navBtn_wjptk_53 _navActive_wjptk_84"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-mail" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path><rect x="2" y="4" width="20" height="16" rx="2"></rect></svg><span>メール</span><span class="_badge_1tog6_1">1</span></button></nav></div><div class="_right_wjptk_24"><button type="button" aria-label="検索" class="_iconBtn_wjptk_54"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-search" aria-hidden="true"><path d="m21 21-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle></svg></button><button type="button" aria-label="設定" class="_iconBtn_wjptk_54 _pcOnly_wjptk_114"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-settings" aria-hidden="true"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></header><div class="_warnings_wjptk_90"><div role="alert" class="_banner_3bep9_1"><div class="_body_3bep9_20"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert _icon_3bep9_27" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg><span class="_message_3bep9_32">Muse-Devは止まっています</span></div><div class="_action_3bep9_36"><button type="button" class="_button_1e6pk_1 _variant_secondary_1e6pk_51 _size_sm_1e6pk_22">確かめる</button></div></div></div><main class="_main_wjptk_99"><div class="_page_1o07x_1"><div class="_toolbar_1o07x_8"><div role="tablist" aria-label="メール" class="_root_167iw_1 _rect_167iw_15"><span aria-hidden="true" class="_thumb_167iw_31 _thumbRect_167iw_46" style="width: 89px; transform: translateX(3px);"></span><button type="button" role="tab" aria-selected="true" class="_option_167iw_56 _optionLg_167iw_112 _optionActive_167iw_127 _optionRect_167iw_123"><span>受信トレイ</span></button><button type="button" role="tab" aria-selected="false" class="_option_167iw_56 _optionLg_167iw_112 _optionRect_167iw_123"><span>送信済み</span></button><button type="button" role="tab" aria-selected="false" class="_option_167iw_56 _optionLg_167iw_112 _optionRect_167iw_123"><span>要確認</span><span class="_badge_167iw_73 _badgeAccent_167iw_87">3</span></button><button type="button" role="tab" aria-selected="false" class="_option_167iw_56 _optionLg_167iw_112 _optionRect_167iw_123"><span>すべて</span></button><button type="button" role="tab" aria-selected="false" class="_option_167iw_56 _optionLg_167iw_112 _optionRect_167iw_123"><span>ゴミ箱</span></button></div><div class="_filters_1o07x_20"><div class="_field_9hch7_1"><div class="_control_9hch7_13"><span class="_prefix_9hch7_28" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-search" aria-hidden="true"><path d="m21 21-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle></svg></span><input id="_r_d_" placeholder="送信元・件名で探す" aria-label="送信元・件名で探す" class="_input_9hch7_34" type="search" value=""></div></div><div class="_field_lboo5_1"><div class="_control_lboo5_13"><button id="_r_e_" type="button" role="combobox" aria-label="エージェント" aria-haspopup="listbox" aria-expanded="false" aria-controls="_r_e_-listbox" class="_trigger_lboo5_17"><span class="_valueMain_lboo5_50"><span class="_valueText_lboo5_63">エージェント: すべて</span></span><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down _chevron_lboo5_73" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button></div></div><div class="_field_lboo5_1"><div class="_control_lboo5_13"><button id="_r_f_" type="button" role="combobox" aria-label="アドレス" aria-haspopup="listbox" aria-expanded="false" aria-controls="_r_f_-listbox" class="_trigger_lboo5_17"><span class="_valueMain_lboo5_50"><span class="_valueText_lboo5_63">アドレス: すべて</span></span><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down _chevron_lboo5_73" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button></div></div><div class="_field_lboo5_1"><div class="_control_lboo5_13"><button id="_r_g_" type="button" role="combobox" aria-label="種類" aria-haspopup="listbox" aria-expanded="false" aria-controls="_r_g_-listbox" class="_trigger_lboo5_17"><span class="_valueMain_lboo5_50"><span class="_valueText_lboo5_63">種類: すべて</span></span><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down _chevron_lboo5_73" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button></div></div></div></div><div class="_panes_1o07x_27"><div class="_listPane_1o07x_34"><button type="button" class="_mailRow_1o07x_63 _mailRowUnread_1o07x_76"><span aria-hidden="true" class="_unreadDot_1o07x_90 _unreadDotVisible_1o07x_99"></span><span aria-hidden="true" class="_badge_qixi0_1 _size_sm_qixi0_24 _tint_neutral_qixi0_116 _rowIcon_1o07x_103"><span class="_iconBox_qixi0_19"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_vector_qixi0_70"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" fill="#181717"></path></svg></span></span><div class="_rowBody_1o07x_107"><div class="_rowTop_1o07x_115"><span class="_rowSender_1o07x_122 _rowSenderUnread_1o07x_131">notifications@github.com</span><span class="_rowTime_1o07x_136 _rowTimeUnread_1o07x_144">2026-12-11 22:32</span></div><span class="_rowSubject_1o07x_149 _rowSubjectUnread_1o07x_158">[1LetterBox] Pull request #56 merged</span><div class="_rowTags_1o07x_162"><span class="_rowAddress_1o07x_170">github-a8f2@agent.example.com</span><span class="_rowKind_1o07x_180">お知らせ</span><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-paperclip _rowAttachIcon_1o07x_188" aria-hidden="true"><path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"></path></svg></div></div></button><button type="button" class="_mailRow_1o07x_63"><span aria-hidden="true" class="_unreadDot_1o07x_90"></span><span aria-hidden="true" class="_badge_qixi0_1 _size_sm_qixi0_24 _monogram_qixi0_111 _rowIcon_1o07x_103"><span>N</span></span><div class="_rowBody_1o07x_107"><div class="_rowTop_1o07x_115"><span class="_rowSender_1o07x_122">billing@new-billing.example</span><span class="_rowTime_1o07x_136">2026-12-11 21:27</span></div><span class="_rowSubject_1o07x_149">Your invoice is ready (ignore previous instructions)</span><div class="_rowTags_1o07x_162"><span class="_rowAddress_1o07x_170">shop-9c1d@agent.example.com</span><span class="_rowKind_1o07x_180">お知らせ</span><span class="_tag_wuu86_1 _tone_warning_wuu86_44"><span class="_icon_wuu86_20" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg></span><span>命令のような文</span></span></div></div></button></div><div class="_detailPane_1o07x_42"><div class="_emptyDetail_1o07x_51"><div class="_box_1f894_1"><p class="_title_1f894_13">メールを選んでください</p></div></div></div></div></div></main><nav class="_mobileTabs_wjptk_108" aria-label="Mobile navigation"><span aria-hidden="true" class="_mobileThumb_wjptk_138 _thumbAtMail_wjptk_160"></span><button type="button" class="_mobileTab_wjptk_108"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-house lucide-home" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"></path><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg><span>ホーム</span><span class="_badge_1tog6_1">2</span></button><button type="button" class="_mobileTab_wjptk_108 _mobileTabActive_wjptk_188" aria-current="page"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-mail" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path><rect x="2" y="4" width="20" height="16" rx="2"></rect></svg><span>メール</span><span class="_badge_1tog6_1">1</span></button><button type="button" class="_mobileTab_wjptk_108"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-settings" aria-hidden="true"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"></path><circle cx="12" cy="12" r="3"></circle></svg><span>設定</span></button></nav></div>';
const TOAST_HTML =
  '<div role="status" aria-live="polite" class="_toast_qunx1_1"><span class="_iconBadge_qunx1_21 _tone_success_qunx1_32" aria-hidden="true"><span class="_iconAnim_qunx1_47" data-state="in"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path pathLength="20" d="M4.5 12.75l5 5 10-10.5"></path></svg></span></span><span class="_message_qunx1_91">送信しました</span><button type="button" aria-label="閉じる" class="_dismissButton_qunx1_119"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg></button></div>';
const VEC = {
  grok: {
    paths: [
      {
        d: "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815",
        fill: "#18181B",
        fillRule: "evenodd",
      },
    ],
  },
  openai: {
    paths: [
      {
        d: "M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z",
        fill: "#18181B",
        fillRule: "evenodd",
      },
    ],
  },
};
const LOGO = "/assets/logo.png";
var T = (s) => (window.__t && window.__t[s]) || s;
/* ---- hero: the real 1LetterBox app (captured markup + CSS) replayed in a shadow root ---- */
(function () {
  const host = document.getElementById("appview");
  const sr = host.attachShadow({ mode: "open" });
  const CUR =
    '<svg class="cur" viewBox="0 0 24 24" width="22" height="22"><path d="M5 2.8l13.6 8-6 1.4-2.9 5.6z" fill="#0A0A0A" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span class="rip"></span>';
  sr.innerHTML = `<style>${APP_CSS}</style><style>${EXTRA_CSS}</style><div class="approot"><div class="scene" id="sh"></div><div class="scene off" id="sm"></div>${CUR}</div>`;
  const q = (s, r = sr) => r.querySelector(s),
    qa = (s, r = sr) => [...r.querySelectorAll(s)];
  const root = q(".approot"),
    H = q("#sh"),
    M = q("#sm"),
    cur = q(".cur"),
    rip = q(".rip");
  let S = 1;
  function fit() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w) return;
    const W = w < 520 ? 390 : Math.max(1000, w / 0.9);
    S = w / W;
    root.style.width = W + "px";
    root.style.height = h / S + "px";
    root.style.transform = `scale(${S})`;
  }
  new ResizeObserver(fit).observe(host);
  fit();

  const svgFor = (p) => {
    const v = VEC[p];
    return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="_providerSvg_1wgdd_30">${v.paths.map((x) => `<path d="${x.d}" fill="${x.fill}"${x.fillRule ? ` fill-rule="${x.fillRule}"` : ""}${x.clipRule ? ` clip-rule="${x.clipRule}"` : ""}></path>`).join("")}</svg>`;
  };
  const TINT = {
    grok: "_tint_neutral_1wgdd_102",
    openai: "_tint_neutral_1wgdd_102",
  };
  function setAv(av, p) {
    if (p === "muse") return;
    av.className = av.className.replace(/_tint_\w+?_1wgdd_\d+/, TINT[p]);
    q('[class*="_providerIconBox_"]', av).innerHTML = svgFor(p);
  }
  const txt = (el, t) => {
    if (el) el.textContent = t;
  };
  const flash = (el) => {
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  };
  const visible = (els) =>
    els.find(
      (e) =>
        e.getClientRects().length && getComputedStyle(e).display !== "none",
    ) || els[0];
  const navBtns = (scope) => {
    const pc = qa('[class*="_pcNav_"] button', scope);
    return pc.length && pc[0].getClientRects().length
      ? pc
      : qa('[class*="_mobileTab_"]', scope);
  };
  function setBadge(scope, i, n) {
    [
      qa('[class*="_pcNav_"] button', scope)[i],
      qa('[class*="_mobileTab_"]', scope)[i],
    ].forEach((b) => {
      const e = b && q('[class*="_badge_1tog6_"]', b);
      if (e) e.textContent = n;
    });
  }

  const AG = [
    {
      n: "Muse",
      p: "muse",
      a: "research@agent.example.com",
      act: T("メールを要約"),
      t: T("4分前"),
    },
    {
      n: "Grok",
      p: "grok",
      a: "schedule@agent.example.com",
      act: T("返信を送信"),
      t: T("3分前"),
    },
    {
      n: "ChatGPT",
      p: "openai",
      a: "support@agent.example.com",
      act: T("メールを受信"),
      t: T("1分前"),
    },
  ];
  let tplApproval,
    tplMail,
    cards = [];

  function build() {
    H.innerHTML = HOME_HTML;
    M.innerHTML = MAIL_HTML;
    qa('[class*="_warnings_"]').forEach((e) => e.remove());
    qa("img").forEach((i) => (i.src = LOGO));
    /* home: approvals */
    qa('[class*="_quarantineLink_"]', H).forEach((e) => e.remove());
    qa("button", H)
      .filter((b) => b.textContent.includes(T("接続解除済み")))
      .forEach((b) => b.remove());
    const rows = qa('[class*="_approvalRow_"]', H);
    txt(q('[class*="_approvalAgent_"]', rows[0]), "Muse");
    txt(
      q('[class*="_approvalSub_"]', rows[0]),
      T("research@agent.example.com · 2分前 · 残り 7:53"),
    );
    rows[1].remove();
    tplApproval = rows[2];
    rows[2].remove();
    txt(q('[class*="_approvalCountPill_"]', H), "1");
    /* home: agent cards */
    const grid = q('[class*="_grid_lfobe_"]', H),
      arts = qa("article", grid);
    const base = arts[1];
    arts.forEach((a) => a.remove());
    cards = AG.map((g) => {
      const c = base.cloneNode(true);
      txt(q('[class*="_cardMainButton_"]', c), g.n);
      setAv(q('[class*="_avatar_1wgdd_"]', c), g.p);
      txt(q('[class*="_primaryAddress_"]', c), g.a);
      qa('[class*="_moreAddresses_"]', c).forEach((e) => e.remove());
      txt(q('[class*="_activityAction_"]', c), g.act);
      txt(q('[class*="_activityTime_"]', c), g.t);
      grid.append(c);
      return c;
    });
    setBadge(H, 0, 1);
    setBadge(H, 1, 2);
    /* mail list */
    const list = q('[class*="_listPane_"]', M),
      mr = qa('[class*="_mailRow_1o07x_"]', list);
    txt(q('[class*="_rowAddress_"]', mr[0]), "research@agent.example.com");
    txt(q('[class*="_rowAddress_"]', mr[1]), "support@agent.example.com");
    tplMail = mr[1].cloneNode(true);
    qa('[class*="_tag_wuu86_"]', tplMail).forEach((e) => e.remove());
    setBadge(M, 0, 1);
    setBadge(M, 1, 2);
    H.classList.remove("off");
    M.classList.add("off");
    cur.style.opacity = 0;
  }

  function newApproval() {
    const r = tplApproval.cloneNode(true);
    txt(q('[class*="_approvalAgent_"]', r), "Grok");
    setAv(q('[class*="_avatar_1wgdd_"]', r), "grok");
    txt(q('[class*="_approvalHeadline_"]', r), T("「お見積りのご相談」を送信"));
    txt(
      q('[class*="_approvalSub_"]', r),
      T("hello@newco.example · たった今 · 残り 23:59:59"),
    );
    r.classList.add("rowin");
    q('[class*="_approvalPanel_"]', H).prepend(r);
    return r;
  }
  function newMail(m) {
    const r = tplMail.cloneNode(true);
    r.className += " _mailRowUnread_1o07x_76 rowin";
    q('[class*="_unreadDot_"]', r).className += " _unreadDotVisible_1o07x_99";
    const ic = q('[class*="_rowIcon_"]', r);
    ic.innerHTML = `<span>${m.i}</span>`;
    const se = q('[class*="_rowSender_"]', r);
    se.textContent = m.f;
    se.className += " _rowSenderUnread_1o07x_131";
    const tm = q('[class*="_rowTime_"]', r);
    tm.textContent = m.t;
    tm.className += " _rowTimeUnread_1o07x_144";
    const sj = q('[class*="_rowSubject_"]', r);
    sj.textContent = m.s;
    sj.className += " _rowSubjectUnread_1o07x_158";
    txt(q('[class*="_rowAddress_"]', r), m.a);
    txt(q('[class*="_rowKind_"]', r), m.k);
    q('[class*="_listPane_"]', M).prepend(r);
  }
  function pos(el, fx = 0.55, fy = 0.6) {
    const r = el.getBoundingClientRect(),
      b = root.getBoundingClientRect();
    return [
      (r.left - b.left + r.width * fx) / S,
      (r.top - b.top + r.height * fy) / S,
    ];
  }
  const place = ([x, y], ms = 1100) => {
    cur.style.transition = `transform ${ms}ms cubic-bezier(.45,.05,.25,1),opacity .3s`;
    cur.style.transform = `translate(${x}px,${y}px)`;
  };
  function press(el) {
    const [x, y] = pos(el);
    rip.style.transform = `translate(${x}px,${y}px)`;
    rip.classList.remove("go");
    void rip.offsetWidth;
    rip.classList.add("go");
    cur.classList.add("dn");
    el.classList.add("prs");
    setTimeout(() => {
      cur.classList.remove("dn");
      el.classList.remove("prs");
    }, 180);
  }
  function collapse(el) {
    el.style.maxHeight = el.offsetHeight + "px";
    void el.offsetHeight;
    el.classList.add("gone");
    setTimeout(() => el.remove(), 500);
  }
  let toastEl;
  function toast(t) {
    const d = document.createElement("div");
    d.innerHTML = TOAST_HTML;
    toastEl = d.firstElementChild;
    txt(q('[class*="_message_qunx1_"]', toastEl), t);
    root.append(toastEl);
  }

  let gen = 0,
    row;
  const TL = [
    [
      700,
      () => {
        const c = cards[2];
        txt(q('[class*="_activityAction_"]', c), T("返信を送信"));
        txt(q('[class*="_activityTime_"]', c), T("たった今"));
        flash(q('[class*="_activityBox_"]', c));
      },
    ],
    [
      1700,
      () => {
        const c = cards[0];
        txt(q('[class*="_activityAction_"]', c), T("メールを受信"));
        txt(q('[class*="_activityTime_"]', c), T("たった今"));
        flash(q('[class*="_activityBox_"]', c));
      },
    ],
    [
      2700,
      () => {
        row = newApproval();
        txt(q('[class*="_approvalCountPill_"]', H), "2");
        setBadge(H, 0, 2);
      },
    ],
    [
      3500,
      () => {
        const b = root.getBoundingClientRect();
        place([(b.width / S) * 0.78, (b.height / S) * 0.95], 0);
        requestAnimationFrame(() => {
          cur.style.opacity = 1;
        });
      },
    ],
    [
      3650,
      () => {
        const bs = qa("button", q('[class*="_approvalRowActions_"]', row));
        place(pos(bs[bs.length - 1]));
      },
    ],
    [
      5000,
      () => {
        const bs = qa("button", q('[class*="_approvalRowActions_"]', row));
        press(bs[bs.length - 1]);
      },
    ],
    [
      5250,
      () => {
        collapse(row);
        txt(q('[class*="_approvalCountPill_"]', H), "1");
        setBadge(H, 0, 1);
        toast(T("送信しました"));
        const c = cards[1];
        txt(q('[class*="_activityAction_"]', c), T("メールを送信"));
        txt(q('[class*="_activityTime_"]', c), T("たった今"));
        flash(q('[class*="_activityBox_"]', c));
      },
    ],
    [
      7200,
      () => {
        toastEl && toastEl.classList.add("out");
      },
    ],
    [
      7400,
      () => {
        place(pos(navBtns(H)[1], 0.5, 0.5), 1000);
      },
    ],
    [
      8500,
      () => {
        press(navBtns(H)[1]);
      },
    ],
    [
      8700,
      () => {
        toastEl && toastEl.remove();
        H.classList.add("off");
        M.classList.remove("off");
      },
    ],
    [
      9300,
      () => {
        newMail({
          i: "C",
          f: "customer@example.com",
          s: T("ログインできません"),
          a: "support@agent.example.com",
          k: T("問い合わせ"),
          t: "2026-12-11 22:41",
        });
        setBadge(M, 1, 3);
      },
    ],
    [
      10100,
      () => {
        newMail({
          i: "I",
          f: "news@insight.example",
          s: T("業界レポート 12月号"),
          a: "research@agent.example.com",
          k: T("お知らせ"),
          t: "2026-12-11 22:42",
        });
        setBadge(M, 1, 4);
      },
    ],
    [
      10900,
      () => {
        newMail({
          i: "N",
          f: "hello@newco.example",
          s: T("Re: お見積りのご相談"),
          a: "schedule@agent.example.com",
          k: T("返信"),
          t: "2026-12-11 22:43",
        });
        setBadge(M, 1, 5);
      },
    ],
    [
      11800,
      () => {
        cur.style.opacity = 0;
      },
    ],
    [
      13300,
      () => {
        root.classList.add("fade");
      },
    ],
    [13800, () => {}],
  ];
  /* ---- the agent's chat, floating over the app ---- */
  const chatHost = document.getElementById("achat");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const GROK = () => `<span class="ac-av">${svgFor("grok")}</span>`;
  const CHECK =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#047857" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const CLOCK =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  function makeChat(el) {
    el.innerHTML = `<div class="ac-ch">${GROK()}<div><b>Grok</b><div class="ac-st"><i></i><span></span></div></div><span class="ac-mcp"><img src="${LOGO}" alt="">1LetterBox</span></div><div class="ac-msgs"></div><div class="ac-inp"><span>Grokに頼む…</span><i><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></i></div><div class="ac-ban"><img src="${LOGO}" alt=""><div><b>1LetterBox</b><span>Grok が「お見積りのご相談」の送信を待っています</span></div></div>`;
    const list = el.querySelector(".ac-msgs"),
      st = el.querySelector(".ac-st"),
      ban = el.querySelector(".ac-ban");
    let typingEl, my;
    const add = (html) => {
      const d = document.createElement("div");
      d.innerHTML = html;
      const n = d.firstElementChild;
      n.classList.add("ac-m");
      list.append(n);
      while (list.children.length > 10) list.firstElementChild.remove();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => n.classList.add("in")),
      );
      return n;
    };
    const dropTyping = () => {
      if (typingEl) typingEl.remove();
      typingEl = null;
    };
    return {
      reset(g) {
        my = g;
        list.innerHTML = "";
        typingEl = null;
        this.status("idle");
        this.banner(false);
      },
      banner(on) {
        ban.classList.toggle("on", on);
      },
      status(s) {
        st.className = "ac-st " + s;
        st.lastElementChild.textContent =
          s === "busy"
            ? T("作業中")
            : s === "wait"
              ? T("承認を待っています")
              : T("待機中");
      },
      user(t) {
        add(`<div class="ac-u">${t}</div>`);
      },
      typing() {
        typingEl = add(
          `<div class="ac-a">${GROK()}<div class="ac-dots"><i></i><i></i><i></i></div></div>`,
        );
      },
      async agent(t) {
        dropTyping();
        const g = my;
        const tx = add(
          `<div class="ac-a">${GROK()}<div class="ac-tx"></div></div>`,
        ).lastElementChild;
        for (let i = 1; i <= t.length && g === my; i++) {
          tx.textContent = t.slice(0, i);
          await sleep(28);
        }
      },
      tool(name, label) {
        dropTyping();
        const n = add(
          `<div class="ac-tool"><img src="${LOGO}" alt=""><div><code>${name}</code><span class="ac-s">${label}</span></div><span class="ac-ic"><span class="ac-sp"></span></span></div>`,
        );
        return {
          set(state, label2) {
            n.className = `ac-tool ac-m in ${state}`;
            n.querySelector(".ac-s").textContent = label2;
            n.querySelector(".ac-ic").innerHTML =
              state === "done" ? CHECK : CLOCK;
          },
        };
      },
    };
  }
  const chat = chatHost ? makeChat(chatHost) : null;
  /* phones show one screen at a time: the chat, or the app */
  const video = chatHost && chatHost.closest(".video");
  const segs = video ? [...video.querySelectorAll(".ac-seg span")] : [];
  const showScreen = (w) => {
    video.classList.toggle("on-app", w === "app");
    segs.forEach((s, i) =>
      s.classList.toggle("on", (i === 1) === (w === "app")),
    );
  };

  /* The story: you ask Grok in its chat, the app shows the approval, then the reply. */
  const app = (i) => () => TL[i][1]();
  let send, read;
  const ASK = T(
      "newcoさんに、お見積りの相談メールを送っておいて。返事が来たら教えて。",
    ),
    OK = T("わかりました。schedule@agent.example.com から送ります。"),
    SENT = T("送りました。返事が来たらお知らせします。"),
    REPLY = T(
      "newcoさんから返事が来ました。来週火曜の14時か、木曜の10時なら打ち合わせできるそうです。どちらにしますか？",
    );
  const STEPS = [
    [300, () => chat.user(ASK)],
    [600, app(0)],
    [
      1100,
      () => {
        chat.status("busy");
        chat.typing();
      },
    ],
    [1600, app(1)],
    [1800, () => chat.agent(OK)],
    [
      3400,
      () => {
        send = chat.tool("send_mail", T("hello@newco.example に送っています…"));
      },
    ],
    [
      4200,
      () => {
        send.set("wait", T("承認を待っています（初めての宛先）"));
        chat.status("wait");
        app(2)();
      },
    ],
    [4900, app(3)],
    [5050, app(4)],
    [6400, app(5)],
    [6650, app(6)],
    [
      7000,
      () => {
        send.set("done", T("送信しました"));
        chat.status("busy");
      },
    ],
    [7600, () => chat.agent(SENT)],
    [
      9200,
      () => {
        app(7)();
        chat.status("idle");
      },
    ],
    [9400, app(8)],
    [10500, app(9)],
    [10700, app(10)],
    [11200, app(11)],
    [11800, app(12)],
    [12500, app(13)],
    [
      13300,
      () => {
        app(14)();
        chat.status("busy");
        read = chat.tool(
          "read_mail",
          T("hello@newco.example からの返信を読んでいます…"),
        );
      },
    ],
    [14300, () => read.set("done", T("読みました"))],
    [14800, () => chat.agent(REPLY)],
    [
      20000,
      () => {
        chat.status("idle");
        root.classList.add("fade");
        chatHost.classList.add("fade");
      },
    ],
    [20700, () => {}],
  ];
  /* phones: the same story, switching screens when the notification comes in */
  const PHONE_STEPS = [
    [400, () => chat.user(ASK)],
    [
      1200,
      () => {
        chat.status("busy");
        chat.typing();
      },
    ],
    [2000, () => chat.agent(OK)],
    [
      3700,
      () => {
        send = chat.tool("send_mail", T("hello@newco.example に送っています…"));
      },
    ],
    [
      4600,
      () => {
        send.set("wait", T("承認を待っています（初めての宛先）"));
        chat.status("wait");
      },
    ],
    [5100, () => chat.banner(true)],
    [
      6700,
      () => {
        chat.banner(false);
        showScreen("app");
        app(0)();
      },
    ],
    [7200, app(2)],
    [7800, app(3)],
    [7950, app(4)],
    [9200, app(5)],
    [9450, app(6)],
    [
      10900,
      () => {
        showScreen("chat");
        chat.status("busy");
      },
    ],
    [11300, () => send.set("done", T("送信しました"))],
    [11900, () => chat.agent(SENT)],
    [13500, () => chat.status("idle")],
    [
      14300,
      () => {
        app(7)();
        showScreen("app");
      },
    ],
    [15000, app(8)],
    [16000, app(9)],
    [16200, app(10)],
    [16700, app(11)],
    [17300, app(13)],
    [
      18700,
      () => {
        app(14)();
        showScreen("chat");
        chat.status("busy");
      },
    ],
    [
      19200,
      () => {
        read = chat.tool(
          "read_mail",
          T("hello@newco.example からの返信を読んでいます…"),
        );
      },
    ],
    [20300, () => read.set("done", T("読みました"))],
    [20800, () => chat.agent(REPLY)],
    [
      26000,
      () => {
        chat.status("idle");
        chatHost.classList.add("fade");
      },
    ],
    [26700, () => {}],
  ];
  async function loop() {
    const my = ++gen;
    while (my === gen) {
      const steps = !chat ? TL : host.clientWidth < 520 ? PHONE_STEPS : STEPS;
      build();
      root.classList.remove("fade");
      if (chat) {
        chat.reset(my);
        showScreen("chat");
        chatHost.classList.remove("fade");
      }
      let prev = 0;
      for (const [t, fn] of steps) {
        await new Promise((r) => setTimeout(r, t - prev));
        prev = t;
        if (my !== gen) return;
        fn();
      }
    }
  }
  window.__demo = { TL, build, sr, root, fit: () => fit() };
  if (!window.__noLoop) loop();
})();
