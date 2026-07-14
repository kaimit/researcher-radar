CREATE TABLE "rr_digests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"subject" text NOT NULL,
	"post_count" integer NOT NULL,
	"status" text NOT NULL,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "rr_feed_state" (
	"slug" text PRIMARY KEY NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	"last_status" text,
	"last_error" text,
	"page_hash" text,
	"baselined_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rr_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"researcher_slug" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone,
	"excerpt" text DEFAULT '' NOT NULL,
	"summary" text,
	"is_backfill" boolean DEFAULT false NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"digest_id" uuid,
	CONSTRAINT "rr_posts_url_unique" UNIQUE("url")
);
--> statement-breakpoint
CREATE TABLE "rr_subscribers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"token" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unsubscribed_at" timestamp with time zone,
	CONSTRAINT "rr_subscribers_email_unique" UNIQUE("email")
);
