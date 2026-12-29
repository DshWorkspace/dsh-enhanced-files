import { useSyncExternalStore } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'

export function FavoriteIcon({ filled = true, size = 16 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 20" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeLinejoin="round" strokeWidth="1.45">
    <path d="m10 1.7 2.52 5.19 5.73.79-4.16 4.01.99 5.71L10 14.69 4.92 17.4l.99-5.71-4.16-4.01 5.73-.79Z" />
  </svg>
}

/** 星标始终针对调用位置的真实路径。只订阅这一项的勾选状态，避免访问历史更新时重绘文件树。 */
export function FavoriteStar({ access, target, t, ...props }) {
  const saved = useSyncExternalStore(access.subscribe, () => access.isFavorite(target))
  if (saved === undefined) return null
  const label = t(saved ? 'removeFavorite' : 'addFavorite')
  return <Button size="sm" data-favorite-star="" aria-label={label} title={label} aria-pressed={saved}
    {...props} onClick={event => {
      event.stopPropagation()
      access.toggle(target)
    }}>
    <FavoriteIcon filled={saved} />
  </Button>
}
