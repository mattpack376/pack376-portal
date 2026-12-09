-- CreateTable
CREATE TABLE "HomepageCampingTile" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "badge" TEXT NOT NULL DEFAULT 'Camping Trips',
    "title" TEXT NOT NULL DEFAULT '2026–2027 Campouts',
    "body" TEXT NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HomepageCampingTile_pkey" PRIMARY KEY ("id")
);

-- Seed: the tile exactly as it was hardcoded on the homepage, so the live site
-- looks the same right after deploy. Edited from the portal after this.
INSERT INTO "HomepageCampingTile" ("id", "badge", "title", "body", "visible", "updatedAt")
VALUES (
    'main',
    'Camping Trips',
    '2026–2027 Campouts',
    E'Camp Conron — Oct 9–12\nCamp Pouch — Mar 19–21\nCamp Alpine — May 7–9\nMemorial Day Camping — May 28–31',
    true,
    CURRENT_TIMESTAMP
);
