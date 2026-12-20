CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"parent_id" uuid,
	"slug" text NOT NULL,
	"name" jsonb NOT NULL,
	"icon" text,
	"attribute_schema" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_slug_key" UNIQUE("slug"),
	CONSTRAINT "categories_slug_check" CHECK ("categories"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("categories"."slug") <= 64),
	CONSTRAINT "categories_parent_check" CHECK ("categories"."parent_id" <> "categories"."id"),
	CONSTRAINT "categories_name_check" CHECK (jsonb_typeof("categories"."name") = 'object' AND jsonb_typeof("categories"."name" -> 'en') = 'string'),
	CONSTRAINT "categories_icon_check" CHECK (char_length("categories"."icon") BETWEEN 1 AND 64),
	CONSTRAINT "categories_attribute_schema_check" CHECK (jsonb_typeof("categories"."attribute_schema") = 'array')
);
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "categories_parent_id_idx" ON "categories" USING btree ("parent_id","sort_order");