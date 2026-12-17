import Link from "next/link";

export const APP_STORE_URL = "https://apps.apple.com/app/pack-376-nyc/id6841258590";
export const GOOGLE_PLAY_URL = "https://play.google.com/store/apps/details?id=org.pack376nyc.app";

/**
 * "Get the app" card: the calendar and push alerts in the Pack 376 NYC app,
 * with an App Store and a Google Play button. `webAlerts` adds a line for
 * people who'd rather get alerts in their browser than install anything.
 */
export default function AppStoreButtons({ webAlerts = false }: { webAlerts?: boolean }) {
  return (
    <div className="app-promo">
      <div className="app-promo-head">
        <span className="app-promo-icon" aria-hidden="true">📱</span>
        <div>
          <h2>Now on the Pack 376 NYC app</h2>
          <p>The pack calendar and push alerts for schedule changes, right on your phone. Free for iPhone, iPad and Android.</p>
        </div>
      </div>
      <div className="app-promo-buttons">
        <a className="store-btn store-btn--apple" href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">
          <span className="store-btn-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
            </svg>
          </span>
          <span>
            <small>Download on the</small>
            App Store
          </span>
        </a>
        <a className="store-btn store-btn--play" href={GOOGLE_PLAY_URL} target="_blank" rel="noopener noreferrer">
          <span className="store-btn-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path fill="#00C3FF" d="M1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924z" />
              <path fill="#00D26A" d="M13.544 10.989l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973z" />
              <path fill="#FFC107" d="M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594z" />
              <path fill="#FF3D57" d="M13.544 13.056l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z" />
            </svg>
          </span>
          <span>
            <small>Get it on</small>
            Google Play
          </span>
        </a>
      </div>
      {webAlerts && (
        <p className="app-promo-note">
          Rather not install an app? <Link href="/alerts">Get alerts in your browser</Link>
        </p>
      )}
    </div>
  );
}
