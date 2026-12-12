/*
 * The "How to Pay" wording and Zelle QR code, shared by the Parent Dashboard's
 * card (PaymentInstructionsCard) and the family balance reminder email, so a
 * change to how families pay is made once.
 */
export const HOW_TO_PAY_TITLE = "How to Pay";

export const HOW_TO_PAY_TEXT =
  "Pay by cash to Dianaliz or Matt at any meeting, or send a Zelle payment using the QR code below.";

export const ZELLE_ADDRESS = "Matt.pack376@gmail.com";

/** Served from /public on both hosts. Emails use it as an absolute URL on the public host. */
export const ZELLE_QR_PATH = "/zelle-payment-qr.png";

export const ZELLE_QR_ALT = `Zelle QR code for GNYC BSA Pack 3376F — ${ZELLE_ADDRESS}`;

export const ZELLE_QR_WIDTH = 120;
export const ZELLE_QR_HEIGHT = 118;
