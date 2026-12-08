/** Find a handwritten or printed member number in a top-left crop. */

function thresholdMask(gray, width, height, cutoff) {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) if (gray[i] < cutoff) mask[i] = 1;
  return mask;
}

function removeLines(mask, width, height) {
  const minWide = Math.max(28, Math.floor(width * 0.2));
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let x = 0;
    while (x < width) {
      while (x < width && !mask[row + x]) x++;
      const start = x;
      while (x < width && mask[row + x]) x++;
      if (x - start >= minWide) mask.fill(0, row + start, row + x);
    }
  }
  const minTall = Math.max(80, Math.floor(height * 0.55));
  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      while (y < height && !mask[y * width + x]) y++;
      const start = y;
      while (y < height && mask[y * width + x]) y++;
      if (y - start >= minTall) {
        for (let i = start; i < y; i++) mask[i * width + x] = 0;
      }
    }
  }
}

function components(mask, width, height) {
  const seen = new Uint8Array(mask.length);
  const boxes = [];
  const stack = [];
  const push = (index) => {
    if (mask[index] && !seen[index]) {
      seen[index] = 1;
      stack.push(index);
    }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = y * width + x;
      if (!mask[start] || seen[start]) continue;
      seen[start] = 1;
      stack.push(start);
      let x0 = x;
      let x1 = x;
      let y0 = y;
      let y1 = y;
      let area = 0;
      while (stack.length) {
        const index = stack.pop();
        const cx = index % width;
        const cy = (index - cx) / width;
        area++;
        if (cx < x0) x0 = cx;
        if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy;
        if (cy > y1) y1 = cy;
        if (cx > 0) push(index - 1);
        if (cx + 1 < width) push(index + 1);
        if (cy > 0) push(index - width);
        if (cy + 1 < height) push(index + width);
      }
      boxes.push({ x0, y0, x1, y1, area });
    }
  }
  return boxes;
}

function digitLike(box, height) {
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  if (bh < 14 || bh > height * 0.9) return false;
  if (bw < 2 || bw > bh * 1.45) return false;
  if (box.area < bh * bw * 0.07) return false;
  return true;
}

function unionBox(a, b) {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
    area: a.area + b.area,
  };
}

/** A 4, 8 or 0 often breaks into two blobs. Stack them back into one digit. */
function mergeStacked(boxes) {
  const list = [...boxes];
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1;
        const minw = Math.min(a.x1 - a.x0, b.x1 - b.x0) + 1;
        const gap = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) - 1;
        if (overlap > minw * 0.45 && gap < 10) {
          list[i] = unionBox(a, b);
          list.splice(j, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  return list.sort((a, b) => a.x0 - b.x0);
}

function clusterRows(boxes) {
  const sorted = [...boxes].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const rows = [];
  for (const box of sorted) {
    const bh = box.y1 - box.y0 + 1;
    const row = rows.find((item) => {
      const overlap = Math.min(item.y1, box.y1) - Math.max(item.y0, box.y0);
      const rh = item.y1 - item.y0 + 1;
      return overlap > 0.4 * Math.min(bh, rh);
    });
    if (!row) {
      rows.push({ boxes: [box], y0: box.y0, y1: box.y1 });
    } else {
      row.boxes.push(box);
      row.y0 = Math.min(row.y0, box.y0);
      row.y1 = Math.max(row.y1, box.y1);
    }
  }
  for (const row of rows) row.boxes = mergeStacked(row.boxes);
  return rows;
}

function rowScore(row, width, height) {
  const count = row.boxes.length;
  if (count < 4 || count > 12) return -1;
  let score = count === 7 ? 100 : count === 6 || count === 8 ? 72 : count === 5 || count === 9 ? 42 : 12;
  const heights = row.boxes.map((box) => box.y1 - box.y0 + 1);
  const mean = heights.reduce((sum, value) => sum + value, 0) / count;
  if (mean < 16) return -1;
  const variance = heights.reduce((sum, value) => sum + (value - mean) ** 2, 0) / count;
  const spread = Math.sqrt(variance) / mean;
  if (spread < 0.28) score += 30;
  else if (spread > 0.6) score -= 25;
  score += (1 - row.y0 / height) * 36;
  if (row.boxes[0].x0 < width * 0.5) score += 16;
  return score;
}

function splitSpan(mask, width, x0, x1, y0, y1) {
  const span = x1 - x0 + 1;
  const tall = y1 - y0 + 1;
  if (span < tall * 2.4) return null;
  const cols = new Float64Array(span);
  for (let x = x0; x <= x1; x++) {
    let ink = 0;
    for (let y = y0; y <= y1; y++) if (mask[y * width + x]) ink++;
    cols[x - x0] = ink / tall;
  }
  const smooth = new Float64Array(span);
  for (let i = 0; i < span; i++) {
    let sum = 0;
    let n = 0;
    for (let k = -2; k <= 2; k++) {
      const j = i + k;
      if (j < 0 || j >= span) continue;
      sum += cols[j];
      n++;
    }
    smooth[i] = sum / n;
  }
  const gaps = [];
  let i = 0;
  while (i < span) {
    if (smooth[i] < 0.045) {
      const start = i;
      while (i < span && smooth[i] < 0.045) i++;
      if (i - start >= 2) gaps.push((start + i) / 2);
    } else i++;
  }
  const cuts = [0, ...gaps, span];
  const parts = [];
  for (let g = 0; g < cuts.length - 1; g++) {
    const a = Math.round(cuts[g]);
    const b = Math.round(cuts[g + 1]) - 1;
    if (b - a < 3) continue;
    parts.push({ x0: x0 + a, y0, x1: x0 + b, y1, area: (b - a) * tall });
  }
  return parts.length >= 5 && parts.length <= 9 ? parts : null;
}

function tighten(gray, width, boxes) {
  return boxes.map((box) => {
    let x0 = box.x1;
    let x1 = box.x0;
    let y0 = box.y1;
    let y1 = box.y0;
    let area = 0;
    for (let y = box.y0; y <= box.y1; y++) {
      const row = y * width;
      for (let x = box.x0; x <= box.x1; x++) {
        if (!gray[row + x]) continue;
        area++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (!area) return box;
    return { x0, y0, x1, y1, area };
  });
}

function refine(mask, width, boxes) {
  if (boxes.length >= 5) return boxes;
  const y0 = Math.min(...boxes.map((box) => box.y0));
  const y1 = Math.max(...boxes.map((box) => box.y1));
  const x0 = Math.min(...boxes.map((box) => box.x0));
  const x1 = Math.max(...boxes.map((box) => box.x1));
  return splitSpan(mask, width, x0, x1, y0, y1) ?? boxes;
}

function bandFallback(mask, width, height) {
  const top = Math.floor(height * 0.92);
  const limit = Math.floor(width * 0.72);
  const density = new Float64Array(top);
  for (let y = 0; y < top; y++) {
    let ink = 0;
    const row = y * width;
    for (let x = 0; x < limit; x++) if (mask[row + x]) ink++;
    density[y] = ink / limit;
  }
  let best = null;
  for (let y = 0; y < top; y++) {
    if (density[y] < 0.012) continue;
    let end = y;
    while (end < top && density[end] >= 0.008) end++;
    const tall = end - y;
    if (tall >= 16 && tall <= height * 0.85) {
      let x0 = width;
      let x1 = 0;
      let area = 0;
      for (let yy = y; yy < end; yy++) {
        const row = yy * width;
        for (let x = 0; x < width; x++) {
          if (!mask[row + x]) continue;
          area++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
        }
      }
      const wide = x1 - x0 + 1;
      if (wide > tall * 2.2 && wide < width * 0.9 && area > tall * 6) {
        const score = 58 + (1 - y / height) * 22;
        if (!best || score > best.score) {
          best = { boxes: [{ x0, y0: y, x1, y1: end - 1, area }], score };
        }
      }
    }
    y = end;
  }
  return best;
}

function bestFromMask(mask, width, height) {
  removeLines(mask, width, height);
  const glyphs = components(mask, width, height).filter((box) => digitLike(box, height));
  let best = null;
  for (const row of clusterRows(glyphs)) {
    const score = rowScore(row, width, height);
    if (score > (best?.score ?? 54)) best = { boxes: row.boxes, score };
  }
  if (!best) {
    const band = bandFallback(mask, width, height);
    if (band) best = band;
  }
  if (!best) return null;
  return { boxes: tighten(mask, width, refine(mask, width, best.boxes)), score: best.score };
}

function inspectGlyph(gray, width, box) {
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  if (w < 4 || h < 8) return null;
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (gray[(box.y0 + y) * width + box.x0 + x] < 165) ink[y * w + x] = 1;
    }
  }
  const outside = new Uint8Array(w * h);
  const stack = [];
  const markOutside = (index) => {
    if (index < 0 || index >= ink.length || outside[index] || ink[index]) return;
    outside[index] = 1;
    stack.push(index);
  };
  for (let x = 0; x < w; x++) {
    markOutside(x);
    markOutside((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    markOutside(y * w);
    markOutside(y * w + w - 1);
  }
  while (stack.length) {
    const index = stack.pop();
    const x = index % w;
    const y = (index - x) / w;
    if (x > 0) markOutside(index - 1);
    if (x + 1 < w) markOutside(index + 1);
    if (y > 0) markOutside(index - w);
    if (y + 1 < h) markOutside(index + w);
  }
  const seen = new Uint8Array(w * h);
  let holes = 0;
  let lower = false;
  let best = 0;
  for (let index = 0; index < ink.length; index++) {
    if (ink[index] || outside[index] || seen[index]) continue;
    let area = 0;
    let sumY = 0;
    const queue = [index];
    seen[index] = 1;
    while (queue.length) {
      const current = queue.pop();
      area++;
      const x = current % w;
      const y = (current - x) / w;
      sumY += y;
      for (const next of [current - 1, current + 1, current - w, current + w]) {
        if (next < 0 || next >= ink.length || seen[next] || ink[next] || outside[next]) continue;
        if (Math.abs((next % w) - x) > 1) continue;
        seen[next] = 1;
        queue.push(next);
      }
    }
    if (area >= 6) {
      holes++;
      if (area > best) {
        best = area;
        lower = sumY / area > h * 0.45;
      }
    }
  }
  let upperRight = 0;
  let upperRightN = 0;
  const xStart = Math.floor(w * 0.72);
  const y0 = Math.floor(h * 0.16);
  const yEnd = Math.floor(h * 0.42);
  for (let y = y0; y < yEnd; y++) {
    for (let x = xStart; x < w; x++) {
      upperRightN++;
      if (ink[y * w + x]) upperRight++;
    }
  }
  return { holes, lower, upperRight: upperRightN ? upperRight / upperRightN : 0 };
}

/** Fix 6/8/9 mix-ups. A zero stays a zero — a pinched loop is not an 8. */
export function correctDigits(number, boxes, gray, width) {
  if (!/^\d{7}$/.test(number) || boxes.length !== 7) return number;
  const chars = number.split("");
  boxes.forEach((box, index) => {
    const glyph = inspectGlyph(gray, width, box);
    if (!glyph) return;
    const ch = chars[index];
    if (ch === "8" && glyph.holes < 2 && glyph.upperRight < 0.08) chars[index] = glyph.lower ? "6" : "9";
    else if ((ch === "6" || ch === "9") && glyph.holes >= 2) chars[index] = "8";
    else if (ch === "5" && glyph.holes === 1 && glyph.lower && glyph.upperRight < 0.08) chars[index] = "6";
  });
  return chars.join("");
}

export function glyphSignature(gray, width, box) {
  const info = inspectGlyph(gray, width, box);
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const dens = [];
  for (let gy = 0; gy < 3; gy++) {
    for (let gx = 0; gx < 3; gx++) {
      let ink = 0;
      let n = 0;
      const x0 = box.x0 + Math.floor((gx * w) / 3);
      const x1 = box.x0 + Math.floor(((gx + 1) * w) / 3);
      const y0 = box.y0 + Math.floor((gy * h) / 3);
      const y1 = box.y0 + Math.floor(((gy + 1) * h) / 3);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          n++;
          if (gray[y * width + x] < 170) ink++;
        }
      }
      dens.push(n ? Math.round((ink / n) * 100) : 0);
    }
  }
  return {
    holes: info?.holes ?? 0,
    aspect: Math.round((w / h) * 100) / 100,
    upperRight: Math.round((info?.upperRight ?? 0) * 100),
    lower: !!info?.lower,
    dens,
  };
}

function middleBar(gray, width, box) {
  const w = box.x1 - box.x0 + 1;
  const y0 = box.y0 + Math.floor((box.y1 - box.y0 + 1) * 0.38);
  const y1 = box.y0 + Math.floor((box.y1 - box.y0 + 1) * 0.64);
  let best = 0;
  for (let y = y0; y <= y1; y++) {
    let run = 0;
    let row = 0;
    const start = y * width;
    for (let x = box.x0; x <= box.x1; x++) {
      if (gray[start + x] < 170) {
        run++;
        if (run > row) row = run;
      } else run = 0;
    }
    if (row > best) best = row;
  }
  return w ? best / w : 0;
}

function rightStem(gray, width, box) {
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const cut = box.x0 + Math.floor(w * 0.5);
  let rows = 0;
  let stem = 0;
  for (let y = box.y0 + Math.floor(h * 0.62); y <= box.y1; y++) {
    rows++;
    let left = 0;
    let right = 0;
    const start = y * width;
    for (let x = box.x0; x <= box.x1; x++) {
      if (gray[start + x] >= 170) continue;
      if (x < cut) left++;
      else right++;
    }
    if (right > 0 && left === 0) stem++;
  }
  return rows ? stem / rows : 0;
}

export function classifyGlyph(gray, width, box) {
  const sign = glyphSignature(gray, width, box);
  const d = sign.dens;
  if (sign.aspect < 0.22) return "1";
  if (middleBar(gray, width, box) > 0.9 && rightStem(gray, width, box) > 0.9) return "4";
  if (sign.holes >= 2) return "8";
  const corners = [d[0], d[2], d[6], d[8]];
  const smallest = Math.min(...corners);
  const largest = Math.max(...corners);
  const side = (d[1] + d[3] + d[5] + d[7]) / 4;
  if (
    sign.holes === 1 &&
    d[4] < side * 0.35 &&
    largest > 0 &&
    smallest > largest * 0.55 &&
    d[3] > 0 &&
    d[5] > 0
  ) {
    return "0";
  }
  if (sign.holes === 1 && sign.lower && d[2] < d[0] * 0.72 && d[6] > d[2]) return "6";
  if (sign.holes === 1 && !sign.lower && d[6] < d[8] * 0.45 && d[8] > 0) return "9";
  if (d[3] < d[2] * 0.25 && d[5] < d[2] * 0.45 && d[8] < d[2] * 0.2 && d[2] > d[0] && d[2] > 0) return "7";
  if (d[6] > d[3] * 1.4 && d[3] < d[0] && d[5] < d[6] * 0.7 && d[8] > 0 && d[6] > d[8] * 0.7 && d[1] > 0) return "2";
  if (sign.upperRight < 30 && d[0] > d[2] && d[8] > d[2] && d[3] > d[1]) return "5";
  if (d[3] < d[5] * 0.45 && d[2] > d[6] && d[0] > 0 && d[8] < d[2] && d[5] > d[4] * 0.4) return "3";
  return "";
}

export function findNumberBoxes(gray, blue, width, height) {
  let best = null;
  for (const cutoff of [78, 115, 150, 185, 215]) {
    const found = bestFromMask(thresholdMask(gray, width, height, cutoff), width, height);
    if (found && (!best || found.score > best.score)) best = found;
  }
  if (blue?.some((value) => value)) {
    const found = bestFromMask(blue.slice(), width, height);
    if (found && (!best || found.score > best.score)) best = found;
  }
  return best;
}
