import type { ServerExtension } from '../../extensions.ts'
import { storybookCanvasRouter } from './routes.ts'
import { registerStorybookMcpTools } from './mcpTool.ts'

/** Everything the core needs to know about the Storybook import — its one line in
 *  `server/extensions.ts` mounts all of it. See .context/reference/storybook.md. */
export const storybookExtension: ServerExtension = {
  id: 'storybook',
  canvasRouter: storybookCanvasRouter,
  registerMcpTools: registerStorybookMcpTools,
}
