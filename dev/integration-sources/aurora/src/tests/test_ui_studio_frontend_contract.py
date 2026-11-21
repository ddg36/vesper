from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
STYLE_BUILDER = ROOT / "ui/modules/ui-studio/view/style-builder.js"
STYLE_BUILDER_CSS = ROOT / "ui/modules/ui-studio/style-builder.css"
STYLE_BUILDER_APP = ROOT / "ui/labs/apps/style-builder/app.js"
LIVE_CODE = ROOT / "ui/modules/ui-studio/view/live-code.js"
PIZARRON = ROOT / "ui/modules/ui-studio/view/pizarron.js"
VIEW_TEMPLATES = ROOT / "ui/modules/ui-studio/view/view-templates.js"
STUDIO_PREVIEW = ROOT / "ui/labs/runtime/studio-preview.js"
LAB_LAUNCHER = ROOT / "ui/labs/runtime/launcher.js"
LAB_GUEST = ROOT / "ui/labs/runtime/guest.js"
LABS_VIEW = ROOT / "ui/modules/labs/view/labs.js"
CORE_VIEW_PREVIEW = ROOT / "ui/labs/apps/core-view-preview/app.js"
AI_VIEW_ACTIONS = ROOT / "ui/components/shared/ai-view-actions.js"
LAB_PREVIEW_HOST = ROOT / "extensions/aihub/content-scripts/lab-preview-host.js"
AURORA_BRIDGE = ROOT / "extensions/aihub/aurora-bridge.js"
LABS_SERVER = ROOT / "src/labs_studio.py"


def _source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_semantic_tool_controllers_register_before_paint():
    cases = [
        (STYLE_BUILDER, "__auroraUiStudioConstructorControllers"),
        (LIVE_CODE, "__auroraUiStudioLiveControllers"),
        (PIZARRON, "__auroraUiStudioPizarronControllers"),
    ]
    for path, registry in cases:
        source = _source(path)
        registry_at = source.index(f"const registry = globalThis.{registry}")
        layout_at = source.rfind("useLayoutEffect(() =>", 0, registry_at)
        effect_at = source.rfind("useEffect(() =>", 0, registry_at)
        assert layout_at >= 0, f"{path.name}: controlador semántico debe registrarse con useLayoutEffect"
        assert layout_at > effect_at, f"{path.name}: el hook más cercano al registro semántico debe ser useLayoutEffect"
        assert registry_at - layout_at < 250, f"{path.name}: el registry debe crearse dentro del useLayoutEffect de registro"


def test_ui_studio_only_announces_the_lab_tab_with_a_ready_bridge():
    labs = _source(LABS_VIEW)
    actions = _source(AI_VIEW_ACTIONS)
    assert "active: () => activeId === 'style-builder' && labBridgesRef.current.has('style-builder')" in labs
    assert "typeof entry.active === 'function'" in actions
    assert "reason: 'view_not_mounted'" in actions


def test_visible_preview_capture_uses_stable_studio_capture_then_memory_crop():
    source = _source(LABS_VIEW)
    capture_at = source.index("capture_preview:")
    capture_block = source[capture_at:source.index("},\n    },", capture_at) + 8]
    assert "captureStudioSurface()" in capture_block
    assert "cropStudioCaptureToPreview" in capture_block
    assert "AURORA_CAPTURE_SELF_RECT" not in capture_block
    assert "async function cropStudioCaptureToPreview" in source
    assert "createImageBitmap" in source


def test_live_code_handles_deleted_artifact_before_remote_fetch_and_preserves_dirty_source():
    source = _source(LIVE_CODE)
    changed_at = source.index("async function applyArtifactChanged")
    changed_block = source[changed_at:source.index("useLayoutEffect(() =>", changed_at)]
    dirty_at = changed_block.index("if (localDirtyRef.current)")
    deleted_at = changed_block.index("if (change.deleted)")
    fetch_at = changed_block.index("fetch(`/labs/components/")
    assert dirty_at < deleted_at < fetch_at
    assert "conservamos tus cambios locales" in changed_block
    assert "setComponentJs('')" in changed_block
    assert "setPageSource('')" in changed_block
    assert "deleted: true" in changed_block


def test_page_editor_marks_local_source_dirty():
    source = _source(LIVE_CODE)
    assert "onInput=${e => { localDirtyRef.current = true; setPageSource(e.currentTarget.value); }}" in source


def test_aurora_labs_template_discovers_and_mounts_real_views_with_data_fixtures():
    template = _source(VIEW_TEMPLATES)
    live_code = _source(LIVE_CODE)
    preview_runtime = _source(STUDIO_PREVIEW)
    launcher = _source(LAB_LAUNCHER)
    guest = _source(LAB_GUEST)
    assert "id: 'aurora-labs'" in template
    assert "ui/modules/labs/view/labs.js" in template
    assert "fetch('/labs/apps'" in template
    assert "activeLab.src" in template
    assert "auroraStudioPreview" in template
    assert "suno-integration" not in template
    assert "function SunoVisual" not in template
    assert "studio-fixtures.js" in preview_runtime
    assert "Sin fixture" in preview_runtime
    assert "installStudioPreview" in launcher
    assert "__auroraStudioFixture.call" in guest
    assert all((ROOT / f"ui/labs/apps/{lab}/studio-fixtures.js").is_file() for lab in ("suno-integration", "musica", "uml", "vtuber2d", "style-builder"))
    assert "findViewTemplate(control.template)" not in live_code
    assert "importViewTemplate(control.template)" in live_code
    assert "action === 'import_template'" in live_code


def test_live_code_discovers_core_surfaces_instead_of_hardcoding_them():
    source = _source(LIVE_CODE)
    assert "fetch('/labs/studio/views'" in source
    assert "fetch(`/labs/studio/views/${encodeURIComponent(templateId)}" in source
    assert "...studioViews.filter" in source
    assert "notifications" not in source


def test_live_code_shows_a_persistent_responsive_component_map_for_every_imported_view():
    source = _source(LIVE_CODE)
    styles = _source(STYLE_BUILDER_CSS)
    assert "normalizeComponentMap(template.graph, template.sourceFiles)" in source
    assert "componentMap: nextComponentMap" in source
    assert 'aria-label="Componentes de la vista"' in source
    assert "persistLiveState({ componentMapOpen: next })" in source
    assert "persistLiveState({ componentSelection: item.name })" in source
    assert 'aria-label="Capas de la vista"' in source
    assert source.index("${layersExplorer}") < source.index("${componentExplorer}")
    assert ".lc-preview-content.has-component-map" in styles
    assert ".lc-component-map" in styles
    assert "@container (max-width: 760px)" in styles
    assert "@container (max-width: 430px)" in styles


def test_component_map_lists_real_preact_instances_and_can_highlight_them():
    live = _source(LIVE_CODE)
    preview = _source(STYLE_BUILDER_APP)
    labs = _source(LABS_VIEW)
    standalone = _source(LAB_PREVIEW_HOST)
    embedded = _source(AURORA_BRIDGE)
    assert "componentMap: normalizeComponentMap" in live
    assert "AURORA_STUDIO_PREVIEW_INSPECTOR" in live
    assert "live-preview-inspector-select" in live
    assert "vnode.__c?.base || vnode.__e" in preview
    assert "doc.querySelectorAll('iframe')" in preview
    assert "buildDocumentLayers(document)" in preview
    assert "kind: 'element'" in preview
    assert "component: nextOwner || ''" in preview
    assert "directText" in preview
    assert "new MutationObserver(() => scheduleInspector(null, 90, false))" in preview
    assert "frameObserver.observe(doc.documentElement" in preview
    assert "if (inspectorRefreshTimer && !replacePending) return" in preview
    assert "settleInspector(source, inspectorGeneration)" in preview
    assert "generation !== inspectorRenderGeneration" in preview
    assert "AURORA_COMPONENT_LAB_INSPECTOR" in preview
    assert "AURORA_COMPONENT_LAB_INSPECTOR_SELECT" in preview
    assert "if (!inspectorRecords.has(highlightedId)) scheduleInspector(null, 0)" in preview
    assert "overflow-anchor:none" in _source(STYLE_BUILDER_CSS)
    assert "previewInstancesSignatureRef" in live
    assert "layerScrollTopRef" in live
    assert "useLayoutEffect(() =>" in live
    assert "reportIfPreviewMoved" in live
    assert "if (nextGeometry === lastGeometry) return" in live
    assert "data-layer-id=${instance.id}" in live
    assert "AURORA_LAB_PREVIEW_INSPECTOR" in labs
    assert "AURORA_LAB_PREVIEW_INSPECTOR_SELECT" in labs
    assert "AURORA_COMPONENT_LAB_INSPECTOR" in standalone
    assert "AURORA_COMPONENT_LAB_INSPECTOR" in embedded


def test_preview_instances_can_be_dragged_and_persist_their_layout_offsets():
    live = _source(LIVE_CODE)
    preview = _source(STYLE_BUILDER_APP)
    styles = _source(STYLE_BUILDER_CSS)
    labs = _source(LABS_VIEW)
    standalone = _source(LAB_PREVIEW_HOST)
    embedded = _source(AURORA_BRIDGE)
    assert "normalizeLayoutOverrides" in live
    assert "layoutMode: data.layoutMode === 'free' ? 'free' : 'snap'" in live
    assert "persistLiveState({ layoutOverrides: next })" in live
    assert "persistLiveState({ layoutMode: next })" in live
    assert '<strong>Capas</strong>' in live
    assert ">Ajustado</" in live
    assert ">Libre</" in live
    assert "Restablecer posición" in live
    assert "live-preview-layout-apply" in live
    assert "AURORA_STUDIO_PREVIEW_LAYOUT_CHANGE" in live
    assert "highlight.addEventListener('pointerdown'" in preview
    assert "highlight.addEventListener('keydown'" in preview
    assert "window.addEventListener('pointermove', move, true)" in preview
    assert "try { highlight.setPointerCapture?.(pointerId); } catch (_) {}" in preview
    assert "window.addEventListener('blur', cancel)" in preview
    assert "keyEvent.key !== 'Escape'" in preview
    assert "else delete next[id]" in preview
    assert "record.element.style.translate" in preview
    assert "Math.round(offset.x / 8) * 8" in preview
    assert "AURORA_COMPONENT_LAB_LAYOUT_CHANGE" in preview
    assert "AURORA_COMPONENT_LAB_LAYOUT_APPLY" in preview
    assert ".lc-preview-component-highlight.is-draggable" in styles
    assert ".lc-preview-layout-grid" in styles
    assert "AURORA_LAB_PREVIEW_LAYOUT_CHANGE" in labs
    assert "AURORA_LAB_PREVIEW_LAYOUT_APPLY" in labs
    assert "AURORA_COMPONENT_LAB_LAYOUT_CHANGE" in standalone
    assert "AURORA_COMPONENT_LAB_LAYOUT_CHANGE" in embedded
    assert "else if (visible)" not in standalone
    assert "else if (visible) deliverLabPreviewSource(id)" not in embedded
    assert "layoutScopeForViewport" in live
    assert "generatedResponsiveLayoutCss" in live
    assert "responsiveLayoutRecipeFromCss" in live
    assert "artifactLayoutState" in live
    assert "generatedCssWithoutRenderRef" in live
    assert "El renderer ya recibió el movimiento mediante LAYOUT_APPLY" in live
    assert "selectedInstance?.kind === 'component' || !hasChildren || allowGroup" in live
    assert "selectedPreviewInstance === id && !allowGroup" in live
    assert "Componente completo con ${selectedDescendantCount} subcapas" in live
    assert "Grupo estructural con ${selectedDescendantCount} subcapas" in live
    assert "Shift + clic para mover todo" in live
    assert "Aurora Studio · layout responsivo generado" in live
    assert "xPct" in live and "yPct" in live
    assert "componentMap: normalizeComponentMap(componentMap)" in live
    assert "record.element.dataset.auroraStudioLayer = record.id" in preview
    assert "layoutScopeForWidth" in preview
    assert "view.innerWidth * requested.xPct / 100" in preview
    assert "if (!hasRequestedOffset)" in preview
    assert "rect.width < view.innerWidth - margin * 2" in preview
    assert "styleEl.textContent = event.data.css" in preview
    assert "scope: event.data?.scope" in standalone
    assert "scope: e.data?.scope" in embedded
    server = _source(LABS_SERVER)
    assert "def _studio_artifact_metadata" in server
    assert '"layoutOverrides": layout' in server
    assert '"componentMap": component_map' in server


def test_layer_tree_can_collapse_and_reorder_visual_stacking():
    live = _source(LIVE_CODE)
    preview = _source(STYLE_BUILDER_APP)
    styles = _source(STYLE_BUILDER_CSS)
    assert "collapsedLayers: normalizeLayerIds" in live
    assert "layerOrder: normalizeLayerIds" in live
    assert "persistLiveState({ collapsedLayers: next })" in live
    assert "persistLiveState({ layerOrder: next })" in live
    assert "toggleLayerCollapsed" in live
    assert "moveLayer(draggedLayerId, instance.id" in live
    assert "const sourceBlock = orderedIds.filter" in live
    assert "ids.splice(insertionIndex, 0, ...sourceBlock)" in live
    assert 'class="lc-layer-drag"' in live
    assert 'draggable="true"' in live
    assert "layerOrder: normalizeLayerIds" in live
    assert "applyRecordStack" in preview
    assert "record.element.style.zIndex" in preview
    assert "layerOrder: structuredClone(layerStackOrder())" in preview
    assert ".lc-layer-collapse" in styles
    assert ".lc-layer-drag" in styles
    assert ".lc-layer-row.is-drop-target" in styles


def test_nested_ui_studio_preview_stops_after_one_level():
    preview = _source(CORE_VIEW_PREVIEW)
    labs = _source(LABS_VIEW)
    assert "MAX_STUDIO_PREVIEW_DEPTH = 1" in preview
    assert "resolveStudioPreviewDepth" in preview
    assert "data-aurora-studio-recursion-boundary" in preview
    assert "studioDepth > MAX_STUDIO_PREVIEW_DEPTH" in preview
    assert "app.id === 'style-builder' && studioPreviewDepth() > 0" in labs
    assert "StudioRecursionBoundary" in labs
