import type { Pattern, Piece } from "./pattern";
import { edgeOf, outline, pieceOf, pointAtLength, polylineLength } from "./pattern";
import type { Vec2 } from "./vec";

/*
 * The pattern sheet as SVG at true scale (1 unit = 1 mm, so it prints at 100 %): each piece's
 * sewing line, its cutting line with seam allowance, notches, grain arrow and label. Back pieces
 * and the right sleeve are drawn as they are cut, face up.
 */

const MM = 10;

/** Offsets a closed polygon outward by `distance` (cm), with mitres capped at twice the distance. */
function offsetPolygon(points: readonly Vec2[], distance: number): Vec2[] {
  const n = points.length;
  return points.map((point, i) => {
    const prev = points[(i - 1 + n) % n]!;
    const next = points[(i + 1) % n]!;
    const e1: Vec2 = [point[0] - prev[0], point[1] - prev[1]];
    const e2: Vec2 = [next[0] - point[0], next[1] - point[1]];
    const n1 = normalOut(e1);
    const n2 = normalOut(e2);
    let mx = n1[0] + n2[0];
    let my = n1[1] + n2[1];
    const length = Math.hypot(mx, my) || 1;
    mx /= length;
    my /= length;
    const cos = mx * n1[0] + my * n1[1];
    const scale = Math.min(2, 1 / Math.max(cos, 0.5));
    return [point[0] + mx * distance * scale, point[1] + my * distance * scale];
  });
}

/** The outward normal of a counter-clockwise outline's edge direction. */
function normalOut([dx, dy]: Vec2): Vec2 {
  const length = Math.hypot(dx, dy) || 1;
  return [dy / length, -dx / length];
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function allowanceFor(piece: Piece, edgeName: string, seam: number, hem: number): number {
  return piece.free.includes(edgeName) && edgeName.includes("hem") ? hem : piece.free.includes(edgeName) && piece.fabric === "trim" ? 0 : seam;
}

export function patternSvg(pattern: Pattern, seamAllowance: number, hemAllowance: number, title: string): string {
  const parts: string[] = [];
  let cursorX = 4;
  let cursorY = 8;
  let rowHeight = 0;
  const sheetWidth = 150;
  let sheetHeight = 0;

  for (const piece of pattern.pieces) {
    const flip = piece.placement.kind === "torso" && piece.placement.side === "back" ? -1 : piece.cut.mirrored ? -1 : 1;
    const sewing = outline(piece).map(([x, y]) => [x * flip, y] as Vec2);
    const ordered = flip === -1 ? [...sewing].reverse() : sewing;
    // One allowance for the whole outline: the largest any of its edges asks for.
    const allowance = Math.max(...piece.edges.map((edge) => allowanceFor(piece, edge.name, seamAllowance, hemAllowance)));
    const cutting = offsetPolygon(ordered, allowance);
    const xs = cutting.map((point) => point[0]);
    const ys = cutting.map((point) => point[1]);
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    if (cursorX + width > sheetWidth && cursorX > 4) {
      cursorX = 4;
      cursorY += rowHeight + 10;
      rowHeight = 0;
    }
    const dx = cursorX - Math.min(...xs);
    const top = cursorY + height;
    const map = ([x, y]: Vec2) => `${((x + dx) * MM).toFixed(1)},${((top - (y - Math.min(...ys))) * MM).toFixed(1)}`;
    const path = (points: readonly Vec2[]) => `M${points.map(map).join("L")}Z`;

    parts.push(`<g id="${piece.name}">`);
    parts.push(`<path d="${path(cutting)}" fill="none" stroke="#111" stroke-width="2"/>`);
    parts.push(`<path d="${path(ordered)}" fill="#f4f1ea" stroke="#555" stroke-width="1.2" stroke-dasharray="8 5"/>`);

    for (const notch of pattern.notches.filter((entry) => entry.piece === piece.name)) {
      const points = edgeOf(pieceOf(pattern, piece.name), notch.edge).points;
      const at = pointAtLength(points, polylineLength(points) * notch.t);
      const p: Vec2 = [at[0] * flip, at[1]];
      for (let k = 0; k < notch.count; k += 1) {
        const offset = (k - (notch.count - 1) / 2) * 0.6;
        parts.push(`<circle cx="${map([p[0] + offset, p[1]]).split(",")[0]}" cy="${map([p[0], p[1]]).split(",")[1]}" r="6" fill="#c0392b"/>`);
      }
    }

    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const arrow = Math.min(height * 0.5, 30);
    const angle = (piece.grain * Math.PI) / 180;
    const a: Vec2 = [cx - (Math.cos(angle) * arrow) / 2, cy - (Math.sin(angle) * arrow) / 2];
    const b: Vec2 = [cx + (Math.cos(angle) * arrow) / 2, cy + (Math.sin(angle) * arrow) / 2];
    parts.push(`<path d="M${map(a)}L${map(b)}" stroke="#1d4ed8" stroke-width="2" marker-start="url(#arrow)" marker-end="url(#arrow)"/>`);
    const [lx, ly] = map([cx + 1.5, cy]).split(",");
    const cut = `${piece.cut.count}${piece.cut.mirrored ? " (koʻzgu)" : ""} × ${piece.fabric === "main" ? "asosiy mato" : piece.fabric === "trim" ? "rezinka" : "astar"}`;
    parts.push(`<text x="${lx}" y="${ly}" font-size="30" font-family="sans-serif" fill="#111">${escape(piece.label)}</text>`);
    parts.push(`<text x="${lx}" y="${Number(ly) + 36}" font-size="22" font-family="sans-serif" fill="#444">${escape(cut)} · ${pattern.size}</text>`);
    parts.push(`</g>`);

    cursorX += width + 8;
    rowHeight = Math.max(rowHeight, height);
    sheetHeight = Math.max(sheetHeight, cursorY + rowHeight + 8);
  }

  const header = `<text x="40" y="40" font-size="34" font-family="sans-serif" fill="#111">${escape(title)} · ${pattern.size} · chok haqi ${seamAllowance} sm · 1:1 (1 birlik = 1 mm)</text><path d="M40,60 L140,60" stroke="#111" stroke-width="3"/><text x="150" y="68" font-size="22" font-family="sans-serif">10 sm</text>`;
  const defs = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#1d4ed8"/></marker></defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidth * MM}mm" height="${sheetHeight * MM}mm" viewBox="0 0 ${sheetWidth * MM} ${sheetHeight * MM}">${defs}<rect width="100%" height="100%" fill="#fff"/>${header}${parts.join("")}</svg>`;
}
