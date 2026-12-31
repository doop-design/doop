ALTER TABLE "canvases" ADD COLUMN IF NOT EXISTS "icon_pack" text;
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "icon_pack" text;
