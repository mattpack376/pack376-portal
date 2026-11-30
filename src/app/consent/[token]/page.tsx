import type { Metadata } from "next";
import Image from "next/image";
import SiteCopyright from "@/components/SiteCopyright";
import { prisma } from "@/lib/prisma";
import PhotoConsentForm from "@/components/PhotoConsentForm";
import { toDateOnlyString, todayDateOnlyString } from "@/lib/dateOnly";
import { isPhotoConsentTokenShape } from "@/lib/photoConsentTokens";

// A one-time link to one family's record: never for search results.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function PhotoConsentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // A path that can't be a consent token never reaches the database.
  const record = isPhotoConsentTokenShape(token)
    ? await prisma.photoConsent.findUnique({
        where: { token },
        include: { scout: { select: { firstName: true } } },
      })
    : null;
  const signedDate = toDateOnlyString(record?.signedDate) ?? todayDateOnlyString();

  return (
    <div className="login-wrap">
      <div className="login-card" style={{ maxWidth: 480 }}>
        <div className="brand">
          <Image src="/cub-scout-emblem.png" alt="Pack 376 Cub Scouts emblem" width={48} height={48} />
          <span className="brand-text">
            <span className="pack-name">Pack 376</span>
          </span>
        </div>
        <h1>{record ? "Photo Consent" : "Link Invalid"}</h1>

        {record ? (
          <PhotoConsentForm
            token={token}
            scoutFirstName={record.scout.firstName}
            facebook={record.facebook}
            website={record.website}
            fliers={record.fliers}
            signedByName={record.signedByName}
            signedRelationship={record.signedRelationship}
            signedDate={signedDate}
          />
        ) : (
          <div className="form-error">This link isn&apos;t valid. Ask your den leader for a new one.</div>
        )}
      </div>
      <footer className="login-footer">
        <SiteCopyright />
      </footer>
    </div>
  );
}
