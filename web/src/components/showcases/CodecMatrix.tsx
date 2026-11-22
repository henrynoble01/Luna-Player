import { SUPPORTED_CONTAINERS, SUPPORTED_SUBTITLES } from "../../data/releases";

export function CodecMatrix() {
  return (
    <section className="lab-section">
      <h2 className="lab-title">Supported formats</h2>
      <dl className="format-list">
        <div>
          <dt>Video containers</dt>
          <dd>{SUPPORTED_CONTAINERS.map((item) => item.ext).join(" · ")}</dd>
        </div>
        <div>
          <dt>Subtitle tracks</dt>
          <dd>{SUPPORTED_SUBTITLES.join(" · ")}</dd>
        </div>
      </dl>
    </section>
  );
}
