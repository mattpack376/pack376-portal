import EnlargeableImage from "@/components/EnlargeableImage";
import {
  HOW_TO_PAY_TEXT,
  HOW_TO_PAY_TITLE,
  ZELLE_ADDRESS,
  ZELLE_QR_ALT,
  ZELLE_QR_HEIGHT,
  ZELLE_QR_PATH,
  ZELLE_QR_WIDTH,
} from "@/lib/paymentInstructions";

/** The same wording and QR the family balance reminder email carries (paymentInstructions.ts). */
export default function PaymentInstructionsCard() {
  return (
    <div className="info-card">
      <h3>💳 {HOW_TO_PAY_TITLE}</h3>
      <p>{HOW_TO_PAY_TEXT}</p>
      <div className="pay-qr-row" style={{ display: "flex", gap: 20, alignItems: "center", flexWrap: "wrap" }}>
        <EnlargeableImage src={ZELLE_QR_PATH} alt={ZELLE_QR_ALT} width={ZELLE_QR_WIDTH} height={ZELLE_QR_HEIGHT} />
        <p style={{ marginBottom: 0 }}>
          <strong>Zelle:</strong> {ZELLE_ADDRESS}
        </p>
      </div>
    </div>
  );
}
