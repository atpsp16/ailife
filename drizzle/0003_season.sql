CREATE TABLE "world_seasons" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"world_id" uuid NOT NULL,
	"season" integer NOT NULL,
	"seed" text NOT NULL,
	"winner_kingdom" text NOT NULL,
	"winner_user_id" text,
	"winner_name" text NOT NULL,
	"kind" text NOT NULL,
	"day" integer NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ended_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "season" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "world_seasons" ADD CONSTRAINT "world_seasons_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_seasons" ADD CONSTRAINT "world_seasons_winner_user_id_user_id_fk" FOREIGN KEY ("winner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "world_seasons_world_season_uq" ON "world_seasons" USING btree ("world_id","season");