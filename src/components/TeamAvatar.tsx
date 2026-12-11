import { colorFor } from '../../shared/types'
import { Avatar } from './ui/avatar'

/** A team's face: its uploaded picture, else its initial on a tint of its
 *  colour, in an app-icon square so it never reads as a person. */
export function TeamAvatar({
  team,
  size = 18,
  className,
}: {
  team: { id: string; name: string; image?: string }
  size?: number
  className?: string
}) {
  return (
    <Avatar
      shape="square"
      name={team.name}
      image={team.image}
      color={colorFor(team.id)}
      size={size}
      className={className}
    />
  )
}
