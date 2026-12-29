import { Replayer } from '@rrweb/replay';
import type { eventWithTime } from '@rrweb/types';
import { useEffect, useRef, useState } from 'react';
import { clock } from './words.ts';

export interface Mark {
  id: string;
  atMs: number;
  label: string;
  kind: 'step' | 'comment' | 'problem';
}

interface Props {
  events: eventWithTime[];
  marks: Mark[];
  /** Where to jump; a new object each time, so that the same moment can be asked for twice. */
  jump: { atMs: number } | null;
  onTime: (ms: number) => void;
}

export function Player({ events, marks, jump, onTime }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const replayer = useRef<Replayer | null>(null);
  const [total, setTotal] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const root = frame.current!;
    const player = new Replayer(events, {
      root,
      mouseTail: false,
      triggerFocus: false,
      showWarning: false,
    });
    replayer.current = player;
    const fit = () => {
      const width = Number(player.iframe.getAttribute('width')) || 1;
      const height = Number(player.iframe.getAttribute('height')) || 1;
      const scale = Math.min(1, root.clientWidth / width);
      player.wrapper.style.transform = `scale(${scale})`;
      root.style.height = `${height * scale}px`;
    };
    player.on('resize', fit);
    player.on('finish', () => setPlaying(false));
    const observer = new ResizeObserver(fit);
    observer.observe(root);
     
    setTotal(player.getMetaData().totalTime);
    player.pause(0);
    return () => {
      observer.disconnect();
      player.destroy();
      root.replaceChildren();
    };
  }, [events]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setTime(Math.min(total, replayer.current?.getCurrentTime() ?? 0));
    }, 100);
    return () => clearInterval(timer);
  }, [playing, total]);

  useEffect(() => onTime(time), [onTime, time]);

  function seek(ms: number) {
    const at = Math.max(0, Math.min(total, ms));
    replayer.current?.pause(at);
    setPlaying(false);
    setTime(at);
  }

  const lastJump = useRef(jump);
  useEffect(() => {
    if (!jump || jump === lastJump.current) return;
    lastJump.current = jump;
     
    seek(jump.atMs);
  });

  function toggle() {
    if (playing) replayer.current?.pause();
    else replayer.current?.play(time >= total ? 0 : time);
    setPlaying(!playing);
  }

  const place = (ms: number) => `${total ? Math.min(100, (Math.max(0, ms) / total) * 100) : 0}%`;

  return (
    <section className="player" aria-label="Replay">
      <div className="screen" ref={frame} />
      <div className="controls">
        <button onClick={toggle}>{playing ? 'Pause' : 'Play'}</button>
        <div className="timeline">
          <input
            type="range"
            aria-label="Time"
            min={0}
            max={total}
            step={100}
            value={time}
            aria-valuetext={clock(time)}
            onChange={(event) => seek(Number(event.target.value))}
          />
          {marks.map((mark) => (
            <button
              key={mark.id}
              className={`mark ${mark.kind}`}
              style={{ left: place(mark.atMs) }}
              title={mark.label}
              aria-label={`${mark.label}, ${clock(mark.atMs)}`}
              onClick={() => seek(mark.atMs)}
            />
          ))}
        </div>
        <span className="time">
          {clock(time)} / {clock(total)}
        </span>
      </div>
    </section>
  );
}
