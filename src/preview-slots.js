/** DSH 可以独立启停文件页、打开方式和 HTML 预览。只替换当前插槽的组件，保留其注入、存储和后续其他插件的修改。 */
export function adaptPreview(ctx, slot, key, decorate) {
  ctx.effect(() => {
    let current
    let restore
    function sync() {
      const entry = ctx.slots.entries(slot).find(({ options }) => (options.key ?? options.id) === key)
      if (current === entry) return
      restore?.()
      current = entry
      if (!entry) return
      const original = entry.component
      const component = decorate(original)
      entry.component = component
      restore = () => { if (entry.component === component) entry.component = original }
    }
    const dispose = ctx.on('slots/changed', changed => { if (slot === changed) sync() })
    sync()
    return () => { dispose(); restore?.() }
  })
}
