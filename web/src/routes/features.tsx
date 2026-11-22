import { createFileRoute } from "@tanstack/react-router";
import { CodecMatrix } from "../components/showcases/CodecMatrix";
import { InteractiveAppShowcase } from "../components/showcases/InteractiveAppShowcase";
import { ShortcutKeyboard } from "../components/showcases/ShortcutKeyboard";
import { StudioAudioDeck } from "../components/showcases/StudioAudioDeck";
import { SubtitleChoreography } from "../components/showcases/SubtitleChoreography";
import { UpscalerComparator } from "../components/showcases/UpscalerComparator";

export const Route = createFileRoute("/features")({ component: FeaturesPage });

const SECTIONS = [
  ["upscaler-lab", "Picture"],
  ["audio-lab", "Sound"],
  ["subtitle-lab", "Subtitles"],
  ["app-frame", "Player & library"],
  ["shortcuts-lab", "Shortcuts & formats"],
];

function FeaturesPage() {
  return (
    <div className="site-width inner-page">
      <header className="page-intro">
        <h1>Player features</h1>
        <p>
          Compare picture settings, listen to the equalizer and browse a sample
          library.
        </p>
      </header>
      <nav className="section-nav" aria-label="Feature sections">
        {SECTIONS.map(([id, name]) => (
          <a key={id} href={`#${id}`}>
            {name}
          </a>
        ))}
      </nav>
      <div className="feature-sections">
        <section id="upscaler-lab">
          <UpscalerComparator />
        </section>
        <section id="audio-lab">
          <StudioAudioDeck />
        </section>
        <section id="subtitle-lab">
          <SubtitleChoreography />
        </section>
        <section id="app-frame" aria-label="Player and library demo">
          <InteractiveAppShowcase initialScreen="library" />
        </section>
        <section id="shortcuts-lab" className="space-y-8">
          <ShortcutKeyboard />
          <CodecMatrix />
        </section>
      </div>
    </div>
  );
}
