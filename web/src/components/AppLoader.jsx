export default function AppLoader({ message = 'Opening Circolife Maps' }) {
  return (
    <div className="app-splash" role="status" aria-live="polite" aria-busy="true">
      <div className="app-splash-bg" aria-hidden>
        <span className="app-splash-glow app-splash-glow-a" />
        <span className="app-splash-glow app-splash-glow-b" />
        <span className="app-splash-grid" />
      </div>

      <div className="app-splash-stage">
        <div className="app-splash-mark-wrap" aria-hidden>
          <span className="app-splash-ring" />
          <img
            className="app-splash-mark"
            src="/brand/favicon-180.png"
            width="72"
            height="72"
            alt=""
            decoding="async"
          />
        </div>

        <img
          className="app-splash-logo"
          src="/brand/circolife-logo.svg"
          alt="Circolife"
          width="220"
          height="74"
          decoding="async"
        />

        <p className="app-splash-product">Maps</p>

        <div className="app-splash-progress" aria-hidden>
          <span className="app-splash-progress-bar" />
        </div>
        <p className="app-splash-copy">{message}</p>
      </div>
    </div>
  );
}
