/**
 * The copyright line at the bottom of every page: inside the public Footer, at
 * the foot of the signed-in portal shell, and under the card on the sign-in,
 * password-reset and photo-consent pages. The login page is a client component
 * built ahead of time, so its year may lag the visitor's until the next deploy;
 * suppressHydrationWarning keeps that from being reported as a mismatch.
 */
export default function SiteCopyright() {
  return (
    <p className="site-copyright" suppressHydrationWarning>
      © {new Date().getFullYear()}. This site is designed and maintained by Bouncer Promos LLC. All rights reserved.
    </p>
  );
}
