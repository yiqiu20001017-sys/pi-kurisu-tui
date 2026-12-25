import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";

const GLANCE = [
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢰⠀⠁⠀⠇⢡⠀⢻⣷⡀⠘⢿⢾⠝⢿⣿⡆⢹⠀⠀⡇⢠⡟⢀⡞⣹⡏⠀⢻⡇⠹⠀⠇⡇⠁⢰⠁⠀⠁⠀⠁⢠⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠄⠀⠁⢠⠇⢸⠀⢸⡿⣟⢦⡀⠳⡿⣌⢻⣞⡌⡆⠀⢃⡞⢀⠎⠴⡽⣀⣀⡈⣧⠁⡆⢳⢣⢁⣸⠁⠀⠁⠀⠁⣿⣇⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠇⡇⠁⢸⢃⢸⠆⣯⠃⠙⡌⢫⠂⠘⢞⢆⠹⣞⡔⢸⡜⠠⢣⠎⠩⠄⠊⣉⣁⣺⡇⡇⢹⣼⠁⡏⠅⠀⠁⠀⠁⡿⡿⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠇⠇⠇⠀⢿⢼⠇⣿⠀⠐⠚⠒⠭⠀⠀⠣⡡⡈⢷⡘⢀⠔⢡⡤⠖⡟⣭⠉⠉⡟⡇⡇⢸⠇⠇⠁⠁⠀⢿⠀⠁⡇⡇⠇⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢠⢹⢹⠀⠿⣼⠃⣷⣤⠖⡟⣛⠛⢻⢿⣆⠨⡘⠠⣕⢁⠀⠈⠀⠀⠳⢤⣶⠗⠁⡇⡇⢸⠄⠇⢸⠁⢰⠿⠀⠁⡇⣿⢸⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢸⢸⡏⡄⢸⡏⠄⣷⠈⠢⣧⣉⣰⡼⠀⠁⠙⢮⠑⢮⠓⠆⠀⠊⠐⠁⠀⠀⠀⠀⢹⡇⢸⠄⠃⢸⠁⠀⠁⠀⠁⡇⢹⠀⢆⠀⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⡄⢧⢃⠘⣰⠇⢻⠠⠂⠔⠉⠉⠀⠀⠀⠀⠀⠃⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣿⡇⠄⢰⠁⢸⠁⠀⠇⠀⠁⢇⠹⡇⠘⡄⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢃⢻⡜⠄⢋⢽⢸⣣⠀⠀⠀⠀⠀⠀⠀⠀⠀⢠⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⡇⡇⠇⢸⠁⣶⠁⠀⢱⠐⢹⠸⢡⣧⠀⠸⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠸⠘⣧⢱⡘⠏⡄⡇⠣⡄⠀⠀⠀⠀⠀⠀⠀⠈⠃⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣧⠄⠇⣼⢁⢻⠁⠀⠉⡄⢇⣇⢇⡾⡆⠀⠱⡀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠇⢹⡄⡇⢻⣱⢹⠀⠙⠦⡀⠀⠀⠀⠀⠀⠀⣀⡠⠤⠔⠐⠀⠀⠀⠀⢐⡕⣿⢸⢁⠇⢹⠘⡇⠀⠁⠇⠸⠸⡙⣷⢻⡀⠀⠘⢄⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢸⠘⢧⢡⠙⣇⠏⡇⠁⠄⠙⠳⢄⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⡴⠟⠅⣿⢸⠹⠀⠇⡄⢣⠀⠀⢼⠀⠇⢷⣱⠧⡹⣄⠀⠈⠢⢀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⡆⢿⣸⠁⢹⠝⣹⠁⠄⠀⠀⠀⠉⠓⠤⣄⡀⠀⠀⠀⠀⢀⡴⠟⠅⠁⢅⠇⢸⠇⢀⠃⡇⢿⠄⠀⠸⠁⢸⠙⡜⠞⢄⠙⢦⡀⠀⠀⠑⠢⡀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⡇⣿⡇⠇⠈⠆⠌⡇⠄⠀⠀⠀⠀⣡⢿⣇⠍⠓⠦⠴⠖⠝⠅⠁⢅⢕⢽⠁⣸⠁⡜⠹⢰⢻⠄⠀⡄⠁⢸⠁⡏⠫⣮⢣⠅⠙⢦⡀⠀⠀⠈",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⡇⣿⢹⢱⠀⠸⠄⢳⣄⣁⣀⣤⢴⢗⢝⢿⣝⠳⢥⢁⣅⢁⣅⢕⢕⢕⣽⠁⡇⢱⢁⠇⣾⢿⠄⠀⡇⠁⢸⠁⡇⠁⠈⠛⢷⠥⣀⠉⠓⠦⣄",
  "⠀⠀⠀⠀⠀⠀⢀⣀⡤⠤⠴⠶⠖⠷⠟⠾⡇⡆⠀⡆⢸⢙⢙⢭⢅⣟⢕⢕⢕⢽⠏⠍⣉⡍⠉⣗⢕⢕⢕⡿⢡⠃⠇⡸⣹⢿⡏⠀⠁⡇⠁⡌⢡⠻⠗⢦⢥⣅⣉⠀⠑⠂⠀⠀",
  "⠀⠀⠀⠀⢠⢶⢍⢍⢙⢽⢝⢽⢝⢽⢝⢽⢧⠼⠀⡇⢹⢽⢝⢽⢽⣗⢕⢕⢕⢽⠇⠅⠧⠝⠁⢿⢕⢕⢕⡇⠹⠀⠁⢠⢟⢽⠃⠀⢁⠃⢡⠁⢹⢽⢝⢵⢔⢬⢝⠹⢕⠶⢥⡀"
] as const;

const LABEL = "◈  LAB MEMBER 004  ◈";
type Ink = Parameters<Theme["fg"]>[0];

function inkAt(x: number, y: number): Ink {
  const eyes = [[44,21],[74,16]];
  for (const [cx,cy] of eyes) {
    if (Math.abs(y-cy) <= 4 && Math.abs(x-cx) <= 5) {
      return y >= cy ? "thinkingMedium" : "thinkingLow";
    }
    if (Math.abs(y-cy) <= 6 && Math.abs(x-cx) <= 9) return "searchMatchText";
  }
  const d = Math.abs(x-64);
  if (y >= 58 && (x <= 30 || x >= 110 || (x >= 42 && x < 50))) return "text";
  if (y >= 54 && x > 50 && x < 79) return y === 62 && x > 61 && x < 69 ? "mdCode" : "thinkingText";
  if (y >= 26 && y <= 54 && x >= 36+Math.max(0,y-30)*0.94 && x <= 80-Math.max(0,y-36)*0.7) return "text";
  if (d > 40) return "mdQuoteBorder";
  return (y <= 10 || (x+y)%13 < 4) ? "mdListBullet" : "accent";
}

// Top-left header: the original 64x16 art is area-averaged down
// to a smaller braille grid and left-aligned with a small margin.
const ART_COLS = 48;
const ART_ROWS = 12;
const LEFT_PAD = 2;
const SCALE_THRESHOLD = 0.42;
const SRC_COLS = GLANCE[0].length;
const SRC_ROWS = GLANCE.length;

const DOTS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0x01], [0, 1, 0x02], [0, 2, 0x04], [1, 0, 0x08],
  [0, 3, 0x40], [1, 1, 0x10], [1, 2, 0x20], [1, 3, 0x80],
];

let scaledArt: string[] | undefined;

function scaleArt(art: readonly string[], cols: number, rows: number, threshold: number): string[] {
  const srcW = SRC_COLS * 2;
  const srcH = SRC_ROWS * 4;
  const src = new Uint8Array(srcW * srcH);
  for (let r = 0; r < art.length; r++) {
    const line = art[r]!;
    for (let c = 0; c < line.length; c++) {
      const bits = line.codePointAt(c)! - 0x2800;
      for (const [dx, dy, bit] of DOTS) {
        if (bits & bit) src[(r * 4 + dy) * srcW + c * 2 + dx] = 1;
      }
    }
  }
  const sx = srcW / (cols * 2);
  const sy = srcH / (rows * 4);
  const result: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = "";
    for (let c = 0; c < cols; c++) {
      let code = 0;
      for (const [dx, dy, bit] of DOTS) {
        const x0 = (c * 2 + dx) * sx, x1 = x0 + sx;
        const y0 = (r * 4 + dy) * sy, y1 = y0 + sy;
        let ink = 0;
        for (let y = Math.floor(y0); y < Math.min(srcH, Math.ceil(y1)); y++) {
          const oy = Math.min(y1, y + 1) - Math.max(y0, y);
          if (oy <= 0) continue;
          for (let x = Math.floor(x0); x < Math.min(srcW, Math.ceil(x1)); x++) {
            const ox = Math.min(x1, x + 1) - Math.max(x0, x);
            if (ox > 0 && src[y * srcW + x]) ink += ox * oy;
          }
        }
        if (ink / (sx * sy) >= threshold) code |= bit;
      }
      line += String.fromCodePoint(0x2800 + code);
    }
    result.push(line);
  }
  return result;
}

function getArt(): string[] {
  if (!scaledArt) scaledArt = scaleArt(GLANCE, ART_COLS, ART_ROWS, SCALE_THRESHOLD);
  return scaledArt;
}

function visibleLength(text: string): number {
  return text.replace(/\x1b\[[0-9;]*m/g, "").length;
}

function leftAligned(text: string, width: number): string {
  const pad = Math.min(LEFT_PAD, Math.max(0, width - visibleLength(text)));
  return " ".repeat(pad) + text;
}

export function renderHeader(width: number, theme?: Theme): string[] {
  const w = Number.isFinite(width) ? Math.floor(width) : 0;
  if (w < 1) return [];
  const plain = !theme || !!process.env.NO_COLOR || process.env.TERM === "dumb" || String(theme.getColorMode()) === "none";
  const paint = (ink: Ink, s: string) => plain || !theme ? s : theme.fg(ink, s);
  const label = w < LABEL.length
    ? paint("accent", LABEL.slice(0, w - 1) + "…")
    : paint("accent", "◈  ") + paint("text", "LAB MEMBER ") + paint("mdCode", "004") + paint("accent", "  ◈");
  const title = leftAligned(label, w);
  if (w < ART_COLS + LEFT_PAD) return [title];
  const art = getArt();
  const lines = art.map((line, row) => {
    let result = "", run = "";
    let current: Ink = "text";
    for (let col = 0; col < ART_COLS; col++) {
      const ch = line[col]!;
      const ink = ch === "\u2800"
        ? current
        : inkAt((col * 2 + 1) * SRC_COLS / ART_COLS, (row * 4 + 2) * SRC_ROWS / ART_ROWS);
      if (ink !== current && run) { result += paint(current, run); run = ""; }
      current = ink;
      run += ch;
    }
    return leftAligned(result + paint(current, run), w);
  });
  const rail = paint("border", "─".repeat(12));
  const caption = rail + "  " + label + "  " + rail;
  return [...lines, leftAligned(caption, w), ""];
}

export default function kurisuHeader(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI || (ctx.mode !== undefined && ctx.mode !== "tui")) return;
    ctx.ui.setHeader(() => {
      let key = "";
      let lines: string[] = [];
      return {
        render(width: number) {
          const theme = ctx.ui.theme;
          const next = [width, theme.name, theme.getColorMode(), process.env.NO_COLOR].join("/");
          if (next !== key) {
            lines = renderHeader(width, theme);
            key = next;
          }
          return lines;
        },
        invalidate() { key = ""; },
      };
    });
  });
}
