
/*************************************************
 * Mindspace Spatial Tracking Worker V3.5.0
 *
 * Sparse Feature Motion Tracking
 *
 * 原生 JavaScript
 * 不依賴 OpenCV.js
 * 多物件獨立特徵追蹤
 * 多尺度影像搜尋
 * 延遲 AI 影格補償
 *************************************************/

"use strict";


const CONFIG = {

MAX_POINTS: 24,

MIN_POINTS: 3,

PATCH_RADIUS: 2,

SEARCH_RADIUS: 5,

MAX_HISTORY: 100,

MAX_HISTORY_AGE: 8000,

MAX_TRACKS: 16,

MAX_PATCH_ERROR: 26,

MAX_AI_AGE: 15000,

HOLD_TIME: 10000,

  // V3.2 柔性追蹤保護

  NEW_TRACK_CONFIRMATIONS: 1,

  SUSPICIOUS_CONFIRMATIONS: 2,

  PENDING_TIMEOUT: 4500,

  DUPLICATE_IOU: 0.82,

  MERGE_COVERAGE: 0.65,

  MAX_AREA_GROWTH: 1.85,

  MAX_SIZE_CHANGE: 1.30,

  MIN_SIZE_CHANGE: 0.75,

  RECOVERY_TIME: 10000,

FEATURE_PROTECTION_RADIUS: 1.5,

// V3.5｜Appearance Re-identification

APPEARANCE_GRID: 24,

APPEARANCE_MIN_SAMPLES: 30,

REID_MIN_CONFIDENCE: 0.55,

REID_MIN_SIMILARITY: 0.84,

REID_MATCH_MARGIN: 0.10,

REID_MAX_AREA_RATIO: 1.85,

REID_MAX_AGE: 10000
};


let tracks = [];

let history = [];

let previous = null;

let nextId = 1;

let generation = 0;
let pendingTracks = [];

let rejectedMerges = 0;

let rejectedDuplicates = 0;
let replayFailures = 0;

let replayRecoveries = 0;

let missingSourceFrames = 0;

let lastDetectionFrameAge = 0;
/*************************************************
 * 01｜基本工具
 *************************************************/

function clamp(v, min, max) {

  return Math.max(min, Math.min(max, v));

}

function median(values) {

  if (!values.length) return 0;

  const sorted = [...values].sort((a, b) => a - b);

  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2

    ? sorted[mid]

    : (sorted[mid - 1] + sorted[mid]) / 2;

}


/*************************************************
 * 02｜建立灰階影像
 *************************************************/

function createGray(data, width, height) {

  const gray = new Uint8Array(width * height);

  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {

    gray[i] = (

      data[j] * 77 +

      data[j + 1] * 150 +

      data[j + 2] * 29

    ) >> 8;

  }

  return {

    data: gray,

    width,

    height

  };

}


/*************************************************
 * 03｜建立多尺度影像
 *************************************************/

function downsample(image) {

  const width = Math.floor(image.width / 2);

  const height = Math.floor(image.height / 2);

  const data = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {

    for (let x = 0; x < width; x++) {

      const index =

        y * 2 * image.width + x * 2;

      data[y * width + x] = (

        image.data[index] +

        image.data[index + 1] +

        image.data[index + image.width] +

        image.data[index + image.width + 1]

      ) >> 2;

    }

  }

  return {

    data,

    width,

    height

  };

}

function makeFrame(message) {

  const rgba = new Uint8ClampedArray(

    message.buffer

  );

  const base = createGray(

    rgba,

    message.width,

    message.height

  );

  const half = downsample(base);

  const quarter = downsample(half);

  return {

    id: message.frameId,

    time: message.time,

    width: message.width,

    height: message.height,

    rgba,

    levels: [base, half, quarter]

  };

}


/*************************************************
 * 04｜影像範圍檢查
 *************************************************/

function inside(image, x, y, margin = 3) {

  return (

    x >= margin &&

    y >= margin &&

    x < image.width - margin &&

    y < image.height - margin

  );

}


/*************************************************
 * 05｜尋找作品內部特徵點
 *
 * 使用局部梯度與角點強度
 *************************************************/

function findFeatures(frame, box) {

  const image = frame.levels[0];

  const data = image.data;

  const w = image.width;

  const h = image.height;

  const left = Math.max(

    5,

    Math.floor(box.x - box.width * 0.40)

  );

  const right = Math.min(

    w - 6,

    Math.ceil(box.x + box.width * 0.40)

  );

  const top = Math.max(

    5,

    Math.floor(box.y - box.height * 0.40)

  );

  const bottom = Math.min(

    h - 6,

    Math.ceil(box.y + box.height * 0.40)

  );

  const candidates = [];

  for (let y = top; y <= bottom; y += 2) {

    for (let x = left; x <= right; x += 2) {

      let xx = 0;

      let yy = 0;

      let xy = 0;

      for (let dy = -1; dy <= 1; dy++) {

        for (let dx = -1; dx <= 1; dx++) {

          const i = (y + dy) * w + x + dx;

          const gx =

            data[i + 1] - data[i - 1];

          const gy =

            data[i + w] - data[i - w];

          xx += gx * gx;

          yy += gy * gy;

          xy += gx * gy;

        }

      }

      const trace = xx + yy;

      const determinant = xx * yy - xy * xy;

      const score = (

        trace -

        Math.sqrt(

          Math.max(

            0,

            trace * trace - 4 * determinant

          )

        )

      ) / 2;

      if (score > 120) {

        candidates.push({

          x,

          y,

          score

        });

      }

    }

  }

  candidates.sort((a, b) => b.score - a.score);

  const points = [];

  const spacing = clamp(

    Math.min(box.width, box.height) * 0.13,

    4,

    10

  );

  for (const candidate of candidates) {

    const tooClose = points.some(point =>

      Math.hypot(

        point.x - candidate.x,

        point.y - candidate.y

      ) < spacing

    );

    if (tooClose) continue;

    points.push({

      x: candidate.x,

      y: candidate.y

    });

    if (points.length >= CONFIG.MAX_POINTS) {

      break;

    }

  }

  return points;

}


/*************************************************
 * 06｜局部特徵影像誤差
 *************************************************/

function patchError(a, b, ax, ay, bx, by) {

  ax = Math.round(ax);

  ay = Math.round(ay);

  bx = Math.round(bx);

  by = Math.round(by);

  const r = CONFIG.PATCH_RADIUS;

  if (

    !inside(a, ax, ay, r + 1) ||

    !inside(b, bx, by, r + 1)

  ) return Infinity;

  let sum = 0;

  let sumSquared = 0;

  let count = 0;

  for (let y = -r; y <= r; y++) {

    const ai = (ay + y) * a.width + ax;

    const bi = (by + y) * b.width + bx;

    for (let x = -r; x <= r; x++) {

      const difference =

        a.data[ai + x] - b.data[bi + x];

      sum += difference;

      sumSquared += difference * difference;

      count++;

    }

  }

  const mean = sum / count;

  return Math.sqrt(

    Math.max(

      0,

      sumSquared / count - mean * mean

    ) + mean * mean * 0.15

  );

}


/*************************************************
 * 07｜多尺度特徵點追蹤
 *************************************************/

function followPoint(from, to, point, hintX, hintY) {

  let moveX = hintX;

  let moveY = hintY;

  let finalError = Infinity;

  for (let level = 2; level >= 0; level--) {

    const scale = 2 ** level;

    const a = from.levels[level];

    const b = to.levels[level];

    const px = point.x / scale;

    const py = point.y / scale;

    if (!inside(a, px, py, 3)) {

      continue;

    }

    const centerX = Math.round(

      px + moveX / scale

    );

    const centerY = Math.round(

      py + moveY / scale

    );

    const radius = level === 2

      ? CONFIG.SEARCH_RADIUS

      : 2;

    let best = null;

    let bestRank = Infinity;

    for (let dy = -radius; dy <= radius; dy++) {

      for (let dx = -radius; dx <= radius; dx++) {

        const x = centerX + dx;

        const y = centerY + dy;

        const error = patchError(

          a, b, px, py, x, y

        );

        const rank =

          error + Math.hypot(dx, dy) * 0.25;

        if (rank < bestRank) {

          bestRank = rank;

          best = {

            x,

            y,

            error

          };

        }

      }

    }

    if (!best) return null;

    moveX = (best.x - px) * scale;

    moveY = (best.y - py) * scale;

    finalError = best.error;

  }

  if (finalError > CONFIG.MAX_PATCH_ERROR) {

    return null;

  }

  const x = point.x + moveX;

  const y = point.y + moveY;

  if (!inside(to.levels[0], x, y, 3)) {

    return null;

  }

  return {

    x,

    y,

    dx: moveX,

    dy: moveY,

    error: finalError

  };

}


/*************************************************
 * 08｜正反向特徵驗證
 *
 * 減少追蹤漂移與錯誤吸附
 *************************************************/

function verifiedPoint(from, to, point, vx, vy) {

  const forward = followPoint(

    from,

    to,

    point,

    vx,

    vy

  );

  if (!forward) return null;

  const backward = followPoint(

    to,

    from,

    forward,

    -forward.dx,

    -forward.dy

  );

  if (!backward) return null;

  const error = Math.hypot(

    backward.x - point.x,

    backward.y - point.y

  );

  if (error > 2.5) return null;

  return forward;

}


/*************************************************
 * 09｜更新單一作品位置
 *************************************************/

function advanceTrack(track, from, to) {

  if (

    !from ||

    from.width !== to.width ||

    from.height !== to.height

  ) return false;

 if (track.points.length < CONFIG.MIN_POINTS) {

  track.state = "occluded";

  track.localConfidence = 0;

  return false;

}

  const dt = clamp(

    (to.time - from.time) / 1000,

    0.01,

    0.25

  );

  const hintX = clamp(track.vx * dt, -24, 24);

  const hintY = clamp(track.vy * dt, -24, 24);

  const matches = [];

  for (const point of track.points) {

    const result = verifiedPoint(

      from,

      to,

      point,

      hintX,

      hintY

    );

    if (result) {

      matches.push(result);

    }

  }

  if (matches.length < CONFIG.MIN_POINTS) {

    track.points = [];

    track.state = "occluded";

    return false;

  }

  const dx = median(matches.map(p => p.dx));

  const dy = median(matches.map(p => p.dy));

  const inliers = matches.filter(point =>

    Math.hypot(

      point.dx - dx,

      point.dy - dy

    ) <= 4.5

  );

  const minimum = Math.max(

    CONFIG.MIN_POINTS,

    Math.ceil(track.points.length * 0.35)

  );

  if (inliers.length < minimum) {

    track.points = [];

    track.state = "occluded";

    return false;

  }

  const moveX = median(inliers.map(p => p.dx));

  const moveY = median(inliers.map(p => p.dy));

  track.x = clamp(

    track.x + moveX,

    0,

    to.width - 1

  );

  track.y = clamp(

    track.y + moveY,

    0,

    to.height - 1

  );

  track.vx = track.vx * 0.35 +

    moveX / dt * 0.65;

  track.vy = track.vy * 0.35 +

    moveY / dt * 0.65;

  track.points = inliers.map(point => ({

    x: point.x,

    y: point.y

  }));

  track.localConfidence =

    inliers.length / CONFIG.MAX_POINTS;

  track.lastSeen = to.time;

  track.state = "detected";

  return true;

}


/*************************************************
 * 10｜保留近期影格
 *
 * 用於補償雲端 AI 回傳延遲
 *************************************************/

function saveHistory(frame) {

  history.push(frame);

  while (

    history.length > CONFIG.MAX_HISTORY ||

    (

      history.length > 1 &&

      frame.time - history[0].time >

        CONFIG.MAX_HISTORY_AGE

    )

  ) {

    history.shift();

  }

}


/*************************************************
 * 11｜AI 確認後建立追蹤候選
 *************************************************/
/*************************************************
 * V3.5｜作品外觀特徵
 *************************************************/

function normalizeHistogram(histogram) {

  const total = histogram.reduce(

    (sum, value) => sum + value,

    0

  );

  if (total <= 0) return histogram;

  return histogram.map(value => value / total);

}


function histogramSimilarity(a, b) {

  if (

    !a ||

    !b ||

    a.length !== b.length

  ) return 0;

  let similarity = 0;

  for (let i = 0; i < a.length; i++) {

    similarity += Math.min(a[i], b[i]);

  }

  return clamp(similarity, 0, 1);

}


function extractAppearance(frame, box) {

  if (!frame || !frame.rgba) return null;

  const rgba = frame.rgba;

  const gray = frame.levels[0].data;

  const w = frame.width;

  const h = frame.height;

  const colors = new Array(64).fill(0);

  const texture = new Array(8).fill(0);

  const saturation = new Array(8).fill(0);

  const grid = CONFIG.APPEARANCE_GRID;

  const left = box.x - box.width * 0.45;

  const top = box.y - box.height * 0.45;

  const sampleWidth = box.width * 0.90;

  const sampleHeight = box.height * 0.90;

  let sampleCount = 0;

  let colorCount = 0;

  let textureCount = 0;

  for (let gy = 0; gy < grid; gy++) {

    for (let gx = 0; gx < grid; gx++) {

      const x = Math.round(

        left +

        (gx + 0.5) / grid * sampleWidth

      );

      const y = Math.round(

        top +

        (gy + 0.5) / grid * sampleHeight

      );

      if (

        x < 2 ||

        y < 2 ||

        x >= w - 2 ||

        y >= h - 2

      ) continue;

      const pixel = y * w + x;

      const index = pixel * 4;

      const r = rgba[index];

      const g = rgba[index + 1];

      const b = rgba[index + 2];

      const maximum = Math.max(r, g, b);

      const minimum = Math.min(r, g, b);

      const sat = maximum > 0

        ? (maximum - minimum) / maximum

        : 0;

      const gradientX = Math.abs(

        gray[pixel + 1] -

        gray[pixel - 1]

      );

      const gradientY = Math.abs(

        gray[pixel + w] -

        gray[pixel - w]

      );

      const gradient = Math.hypot(

        gradientX,

        gradientY

      );

      // 降低平坦、低彩度桌面背景的影響。

      const weight =

        0.15 +

        sat * 1.5 +

        Math.min(gradient / 80, 1);

      const rb = Math.min(

        3,

        Math.floor(r / 64)

      );

      const gb = Math.min(

        3,

        Math.floor(g / 64)

      );

      const bb = Math.min(

        3,

        Math.floor(b / 64)

      );

      const colorIndex =

        rb * 16 + gb * 4 + bb;

      colors[colorIndex] += weight;

      colorCount += weight;

      const saturationIndex = Math.min(

        7,

        Math.floor(sat * 8)

      );

      saturation[saturationIndex] += weight;

      const textureIndex = Math.min(

        7,

        Math.floor(gradient / 24)

      );

      texture[textureIndex] += weight;

      textureCount += weight;

      sampleCount++;

    }

  }

  if (

    sampleCount < CONFIG.APPEARANCE_MIN_SAMPLES ||

    colorCount <= 0 ||

    textureCount <= 0

  ) {

    return null;

  }

  // 使用不受寬高互換影響的比例。

  const aspect =

    Math.min(box.width, box.height) /

    Math.max(1, box.width, box.height);

  return {

    colors: normalizeHistogram(colors),

    texture: normalizeHistogram(texture),

    saturation: normalizeHistogram(saturation),

    aspect,

    sampleCount

  };

}


function compareAppearance(a, b) {

  if (!a || !b) return 0;

  const colorScore = histogramSimilarity(

    a.colors,

    b.colors

  );

  const textureScore = histogramSimilarity(

    a.texture,

    b.texture

  );

  const saturationScore = histogramSimilarity(

    a.saturation,

    b.saturation

  );

  const aspectScore = clamp(

    1 - Math.abs(a.aspect - b.aspect),

    0,

    1

  );

  return (

    colorScore * 0.60 +

    textureScore * 0.15 +

    saturationScore * 0.15 +

    aspectScore * 0.10

  );

}
function createCandidate(detection, frame) {

  const track = {

    id: 0,

    x: detection.x * frame.width,

    y: detection.y * frame.height,

    width: detection.width * frame.width,

    height: detection.height * frame.height,

    confidence: detection.confidence,

    localConfidence: 0,

    vx: 0,

    vy: 0,

    points: [],

    lastSeen: frame.time,

    lastAISeen: frame.time,

    bornAt: frame.time,

    state: "detected"

  };

 track.points = findFeatures(frame, track);

track.appearance = extractAppearance(

  frame,

  track

);

track.appearanceUpdatedAt = frame.time;

track.reidentifiedAt = 0;

track.reidentificationCount = 0;

track.identitySimilarity = 0;

return track;
}


/*************************************************
 * 12｜補償 AI 回傳時的物件移動
 *************************************************/

function replayCandidate(candidate, sourceFrame) {

  let last = sourceFrame;

  const newerFrames = history.filter(frame =>

    frame.id > sourceFrame.id

  );

  for (const frame of newerFrames) {

    if (!advanceTrack(candidate, last, frame)) {

      return false;

    }

    last = frame;

  }

  return true;

}
function retryReplayCandidate(detection, sourceFrame) {

  if (!previous || !sourceFrame) {

    return null;

  }

  const age = previous.time - sourceFrame.time;

  // 過舊的影像不進行第二次補償。

  if (age > 1800 || age < 0) {

    return null;

  }

  const candidate = createCandidate(

    detection,

    sourceFrame

  );

  if (candidate.points.length < CONFIG.MIN_POINTS) {

    return null;

  }

  const newerFrames = history.filter(frame =>

    frame.id > sourceFrame.id

  );

  let last = sourceFrame;

  let index = 0;

  while (index < newerFrames.length) {

    const target = newerFrames[index];

    const trial = {

      ...candidate,

      points: candidate.points.map(point => ({

        ...point

      }))

    };

    if (advanceTrack(trial, last, target)) {

      Object.assign(candidate, trial);

      last = target;

      index++;

      continue;

    }

    // 嘗試跨過一個可能模糊的影格。

    const alternative = newerFrames[index + 1];

    if (

      !alternative ||

      alternative.time - last.time > 150

    ) {

      return null;

    }

    const secondTrial = {

      ...candidate,

      points: candidate.points.map(point => ({

        ...point

      }))

    };

    if (

      !advanceTrack(

        secondTrial,

        last,

        alternative

      )

    ) {

      return null;

    }

    Object.assign(candidate, secondTrial);

    last = alternative;

    index += 2;

  }

  if (

    candidate.points.length < CONFIG.MIN_POINTS ||

    last.id !== previous.id

  ) {

    return null;

  }

  candidate.state = "detected";

  candidate.lastSeen = previous.time;

  candidate.lastAISeen = sourceFrame.time;

  return candidate;

}

/*************************************************
 * 13｜多物件配對
 *************************************************/


function matchCost(track, candidate) {

  const recovering =

    track.state === "occluded";

  const distance = Math.hypot(

    track.x - candidate.x,

    track.y - candidate.y

  );

  const size = Math.max(

    track.width,

    track.height,

    candidate.width,

    candidate.height

  );

  const gate = recovering

    ? Math.max(30, Math.min(100, size * 1.8))

    : Math.max(20, Math.min(90, size * 1.3));

  if (distance > gate) {

    return Infinity;

  }

  const areaA =

    track.width * track.height;

  const areaB =

    candidate.width * candidate.height;

  const areaError = Math.abs(

    Math.log(

      Math.max(1, areaB) /

      Math.max(1, areaA)

    )

  );

  if (areaError > Math.log(2.5)) {

    return Infinity;

  }

  return (

    distance / gate +

    Math.min(areaError, 2) * 0.35

  );

}



/*************************************************
 * V3.1｜Multi-object Identity Protection
 *************************************************/

function boxEdges(box) {

  return {

    left: box.x - box.width / 2,

    right: box.x + box.width / 2,

    top: box.y - box.height / 2,

    bottom: box.y + box.height / 2

  };

}

function boxArea(box) {

  return Math.max(

    1,

    box.width * box.height

  );

}

function intersectionArea(a, b) {

  const A = boxEdges(a);

  const B = boxEdges(b);

  const width = Math.max(

    0,

    Math.min(A.right, B.right) -

    Math.max(A.left, B.left)

  );

  const height = Math.max(

    0,

    Math.min(A.bottom, B.bottom) -

    Math.max(A.top, B.top)

  );

  return width * height;

}

function boxIoU(a, b) {

  const intersection =

    intersectionArea(a, b);

  const union =

    boxArea(a) +

    boxArea(b) -

    intersection;

  return intersection /

    Math.max(1, union);

}

function coverageOf(target, container) {

  return intersectionArea(

    target,

    container

  ) / boxArea(target);

}

function containsCenter(container, target) {

  const edges = boxEdges(container);

  return (

    target.x >= edges.left &&

    target.x <= edges.right &&

    target.y >= edges.top &&

    target.y <= edges.bottom

  );

}


/*************************************************
 * 01｜辨識框是否為錯誤合併
 *************************************************/

function isMergedCandidate(candidate, references) {

  const covered = references.filter(track => {

    return (

      containsCenter(candidate, track) &&

      coverageOf(track, candidate) >=

        CONFIG.MERGE_COVERAGE

    );

  });

  if (covered.length < 2) {

    return false;

  }

  const largestArea = Math.max(

    ...covered.map(boxArea)

  );

  return (

    boxArea(candidate) >

      largestArea * 1.25

  );

}


/*************************************************
 * 02｜移除重複 AI 辨識框
 *************************************************/


function removeDuplicateCandidates(candidates) {

  const sorted = [...candidates].sort(

    (a, b) => b.confidence - a.confidence

  );

  const accepted = [];

  for (const candidate of sorted) {

    const duplicate = accepted.some(other => {

      const areaRatio =

        Math.min(

          boxArea(candidate),

          boxArea(other)

        ) /

        Math.max(

          boxArea(candidate),

          boxArea(other)

        );

      const distance = Math.hypot(

        candidate.x - other.x,

        candidate.y - other.y

      );

      const centerThreshold = Math.max(

        2,

        Math.min(

          candidate.width,

          candidate.height,

          other.width,

          other.height

        ) * 0.12

      );

      return (

        areaRatio > 0.80 &&

        boxIoU(candidate, other) >

          CONFIG.DUPLICATE_IOU &&

        distance < centerThreshold

      );

    });

    if (duplicate) {

      rejectedDuplicates++;

      continue;

    }

    accepted.push(candidate);

  }

  return accepted;

}



/*************************************************
 * 03｜同一批辨識結果中的大型合併框
 *************************************************/

function removeMergedCandidates(candidates) {

  return candidates.filter(candidate => {

    const smaller = candidates.filter(other => {

      return (

        other !== candidate &&

        boxArea(other) <

          boxArea(candidate) * 0.80

      );

    });

    const references =

      removeDuplicateCandidates(smaller);

    const merged = isMergedCandidate(

      candidate,

      references

    );

    if (merged) {

      rejectedMerges++;

    }

    return !merged;

  });

}


/*************************************************
 * 04｜限制既有作品尺寸突然放大
 *************************************************/

function safeSizeUpdate(track, candidate) {

  const areaRatio =

    boxArea(candidate) /

    boxArea(track);

  if (

    areaRatio > CONFIG.MAX_AREA_GROWTH

  ) {

    return {

      width: track.width,

      height: track.height

    };

  }

  return {

    width: clamp(

      candidate.width,

      track.width * CONFIG.MIN_SIZE_CHANGE,

      track.width * CONFIG.MAX_SIZE_CHANGE

    ),

    height: clamp(

      candidate.height,

      track.height * CONFIG.MIN_SIZE_CHANGE,

      track.height * CONFIG.MAX_SIZE_CHANGE

    )

  };

}


/*************************************************
 * 05｜保護既有作品的特徵點
 *************************************************/


function protectFeatureOwnership(candidate, ownerId) {

  const originalPoints = candidate.points || [];

  const protectedPoints = originalPoints.filter(point => {

    for (const other of tracks) {

      if (other.id === ownerId) continue;

      if (other.state !== "detected") continue;

      for (const existing of other.points) {

        const distance = Math.hypot(

          point.x - existing.x,

          point.y - existing.y

        );

        if (

          distance <

          CONFIG.FEATURE_PROTECTION_RADIUS

        ) {

          return false;

        }

      }

    }

    return true;

  });

  // 優先使用獨立特徵點

  if (

    protectedPoints.length >=

    CONFIG.MIN_POINTS

  ) {

    return protectedPoints;

  }

  // 已存在的作品不因為靠近其他作品
  // 就失去全部有效特徵點

  if (

    ownerId !== null &&

    originalPoints.length >=

      CONFIG.MIN_POINTS

  ) {

    return originalPoints;

  }

  return protectedPoints;

}



/*************************************************
 * 06｜避免新作品重複出現在既有作品上
 *************************************************/


function overlapsExistingTrack(candidate) {

  return tracks.some(track => {

    const distance = Math.hypot(

      candidate.x - track.x,

      candidate.y - track.y

    );

    const radius = Math.max(

      2,

      Math.min(

        candidate.width,

        candidate.height,

        track.width,

        track.height

      ) * 0.15

    );

    const areaRatio =

      Math.min(

        boxArea(candidate),

        boxArea(track)

      ) /

      Math.max(

        boxArea(candidate),

        boxArea(track)

      );

    return (

      boxIoU(candidate, track) > 0.80 &&

      distance < radius &&

      areaRatio > 0.75

    );

  });

}

/*************************************************
 * V3.2｜可疑新作品判斷
 *************************************************/

function isSuspiciousCandidate(candidate) {

  return tracks.some(track => {

    const overlap = boxIoU(

      candidate,

      track

    );

    const distance = Math.hypot(

      candidate.x - track.x,

      candidate.y - track.y

    );

    const size = Math.max(

      candidate.width,

      candidate.height,

      track.width,

      track.height

    );

    return (

      overlap > 0.35 ||

      (

        distance < size * 0.65 &&

        boxArea(candidate) >

          boxArea(track) * 1.35

      )

    );

  });

}



/*************************************************
 * 07｜新作品二次確認
 *************************************************/

function confirmNewCandidates(candidates, now) {

  const previousPending = pendingTracks.filter(

    item =>

      now - item.lastSeen <

      CONFIG.PENDING_TIMEOUT

  );

  const nextPending = [];

  const usedPending = new Set();

  for (const candidate of candidates) {

    // 保留大型幽靈光圈攔截機制

    if (isMergedCandidate(candidate, tracks)) {

      rejectedMerges++;

      continue;

    }

    // 只排除高度相似的重複作品

    if (overlapsExistingTrack(candidate)) {

      rejectedDuplicates++;

      continue;

    }

    const suspicious =

      isSuspiciousCandidate(candidate);

    const requiredConfirmations = suspicious

      ? CONFIG.SUSPICIOUS_CONFIRMATIONS

      : CONFIG.NEW_TRACK_CONFIRMATIONS;

    let best = null;

    let bestIndex = -1;

    let bestCost = Infinity;

    previousPending.forEach((pending, index) => {

      if (usedPending.has(index)) return;

      const cost = matchCost(

        pending,

        candidate

      );

      if (cost < bestCost) {

        best = pending;

        bestIndex = index;

        bestCost = cost;

      }

    });

    let confirmations = 1;

    if (best && bestCost < 0.85) {

      usedPending.add(bestIndex);

      confirmations = best.confirmations + 1;

    }

    const protectedPoints =

      protectFeatureOwnership(

        candidate,

        null

      );

    if (

      confirmations < requiredConfirmations ||

      protectedPoints.length < CONFIG.MIN_POINTS

    ) {

      nextPending.push({

        x: candidate.x,

        y: candidate.y,

        width: candidate.width,

        height: candidate.height,

        confirmations,

        lastSeen: now

      });

      continue;

    }

    if (

      tracks.length >= CONFIG.MAX_TRACKS

    ) continue;

    candidate.points = protectedPoints;

    candidate.id = nextId++;

    candidate.bornAt = now;

    candidate.lastSeen = now;

    candidate.state = "detected";

    candidate.localConfidence =

      protectedPoints.length /

      CONFIG.MAX_POINTS;

    tracks.push(candidate);

  }

  pendingTracks = nextPending;

}


/*************************************************
 * 14｜AI 校正
 *************************************************/

/*************************************************
 * 14｜AI 校正 V3.1
 *************************************************/


/*************************************************
 * 14｜AI 校正 V3.2
 *************************************************/
/*************************************************
 * V3.5｜遺失作品身分重新配對
 *************************************************/

function recoverLostIdentities(

  candidates,

  usedTracks,

  usedCandidates,

  now

) {

  const proposals = [];

  for (const track of tracks) {

    if (usedTracks.has(track.id)) continue;

    // 不搶走仍然正常追蹤的作品。

    if (track.state !== "occluded") continue;

    if (!track.appearance) continue;

    if (

      now - track.lastSeen >

      CONFIG.REID_MAX_AGE

    ) continue;

    candidates.forEach((candidate, index) => {

      if (usedCandidates.has(index)) return;

      if (!candidate.appearance) return;

      if (

        candidate.confidence <

        CONFIG.REID_MIN_CONFIDENCE

      ) return;

      const areaRatio =

        Math.max(

          boxArea(track),

          boxArea(candidate)

        ) /

        Math.min(

          boxArea(track),

          boxArea(candidate)

        );

      if (

        areaRatio >

        CONFIG.REID_MAX_AREA_RATIO

      ) return;

      // 新位置不能已經被其他可見作品佔據。

      const occupied = tracks.some(other =>

        other.id !== track.id &&

        other.state === "detected" &&

        boxIoU(other, candidate) > 0.45

      );

      if (occupied) return;

      const similarity = compareAppearance(

        track.appearance,

        candidate.appearance

      );

      proposals.push({

        track,

        candidate,

        index,

        similarity

      });

    });

  }

  proposals.sort(

    (a, b) => b.similarity - a.similarity

  );

  const accepted = [];

  for (const proposal of proposals) {

    if (

      proposal.similarity <

      CONFIG.REID_MIN_SIMILARITY

    ) continue;

    if (

      usedTracks.has(proposal.track.id) ||

      usedCandidates.has(proposal.index)

    ) continue;

    // 同一件舊作品是否有其他相似候選？

    const competingCandidate = proposals.find(other =>

      other !== proposal &&

      other.track.id === proposal.track.id &&

      other.index !== proposal.index

    );

    // 同一件新作品是否與其他舊作品相似？

    const competingTrack = proposals.find(other =>

      other !== proposal &&

      other.index === proposal.index &&

      other.track.id !== proposal.track.id

    );

    if (

      competingCandidate &&

      proposal.similarity -

        competingCandidate.similarity <

        CONFIG.REID_MATCH_MARGIN

    ) continue;

    if (

      competingTrack &&

      proposal.similarity -

        competingTrack.similarity <

        CONFIG.REID_MATCH_MARGIN

    ) continue;

    const track = proposal.track;

    const candidate = proposal.candidate;

    const points = protectFeatureOwnership(

      candidate,

      track.id

    );

    if (

      points.length < CONFIG.MIN_POINTS

    ) continue;

    const size = safeSizeUpdate(

      track,

      candidate

    );

    // 保留原本的 ID 與 bornAt。

    track.x = candidate.x;

    track.y = candidate.y;

    track.width = size.width;

    track.height = size.height;

    track.points = points;

    track.vx = candidate.vx || 0;

    track.vy = candidate.vy || 0;

    track.confidence = candidate.confidence;

    track.localConfidence =

      points.length / CONFIG.MAX_POINTS;

    track.lastAISeen = candidate.lastAISeen;

    track.lastSeen = now;

    track.state = "detected";

    track.reidentifiedAt = now;

    track.reidentificationCount =

      (track.reidentificationCount || 0) + 1;

    track.identitySimilarity =

      proposal.similarity;

    usedTracks.add(track.id);

    usedCandidates.add(proposal.index);

    accepted.push({

      id: track.id,

      similarity: proposal.similarity

    });

  }

  return accepted;

}
function applyDetections(message) {

  const sourceFrame = history.find(frame =>

    frame.id === message.frameId

  );
if (!sourceFrame || !previous) {

  missingSourceFrames++;

  publish("detections");

  return;

}

lastDetectionFrameAge = Math.round(

  previous.time - sourceFrame.time

);

  let candidates = [];

  const now = previous.time;

 // A｜建立候選作品 V3.4

for (const detection of message.detections) {

  let candidate = createCandidate(

    detection,

    sourceFrame

  );

  const replayed = replayCandidate(

    candidate,

    sourceFrame

  );

  if (!replayed) {

    replayFailures++;

    const recovered = retryReplayCandidate(

      detection,

      sourceFrame

    );

    if (recovered) {

      candidate = recovered;

      replayRecoveries++;

    } else {

      // 無法驗證最新位置時，不使用過期座標。

      continue;

    }

  }

  if (

    candidate.points.length < CONFIG.MIN_POINTS

  ) {

    continue;

  }

  candidate.lastAISeen = sourceFrame.time;

  candidate.lastSeen = now;

  candidate.state = "detected";

  candidates.push(candidate);

}
  // B｜僅排除高度重複的辨識框

  candidates = removeDuplicateCandidates(

    candidates

  );

  // C｜攔截大型合併框

  candidates = removeMergedCandidates(

    candidates

  );

  // D｜保留近期既有作品

  const existingTracks = tracks.filter(track =>

    now - track.lastSeen < CONFIG.RECOVERY_TIME

  );

  candidates = candidates.filter(candidate => {

    if (

      isMergedCandidate(

        candidate,

        existingTracks

      )

    ) {

      rejectedMerges++;

      return false;

    }

    return true;

  });

  // E｜優先配對既有作品

  const pairs = [];

  for (const track of tracks) {

    candidates.forEach((candidate, index) => {

      const areaRatio =

        boxArea(candidate) /

        boxArea(track);

      if (

        areaRatio > CONFIG.MAX_AREA_GROWTH

      ) return;
// 遮擋作品不能只依賴位置距離配對。

if (

  track.state === "occluded" &&

  track.appearance &&

  candidate.appearance

) {

  const similarity = compareAppearance(

    track.appearance,

    candidate.appearance

  );

  if (

    similarity < CONFIG.REID_MIN_SIMILARITY

  ) return;

}
      const baseCost = matchCost(

        track,

        candidate

      );

      if (!Number.isFinite(baseCost)) {

        return;

      }

      const overlap = boxIoU(

        track,

        candidate

      );

     const appearancePenalty =

  track.appearance && candidate.appearance

    ? (

        1 - compareAppearance(

          track.appearance,

          candidate.appearance

        )

      ) * 0.35

    : 0;

const cost =

  baseCost +

  (1 - overlap) * 0.15 +

  appearancePenalty;

      pairs.push({

        track,

        index,

        cost

      });

    });

  }

  pairs.sort((a, b) => a.cost - b.cost);

  const usedTracks = new Set();

  const usedCandidates = new Set();

  // F｜更新或恢復既有作品

  for (const pair of pairs) {

    if (

      usedTracks.has(pair.track.id) ||

      usedCandidates.has(pair.index)

    ) continue;

    const candidate = candidates[pair.index];

    const track = pair.track;

    const protectedPoints =

      protectFeatureOwnership(

        candidate,

        track.id

      );

    if (

      protectedPoints.length <

        CONFIG.MIN_POINTS

    ) {

      continue;

    }

    const size = safeSizeUpdate(

      track,

      candidate

    );

    const recovering =

      track.state === "occluded";

    track.x = candidate.x;

    track.y = candidate.y;

    track.width = size.width;

    track.height = size.height;

    track.points = protectedPoints;

    track.localConfidence =

      protectedPoints.length /

      CONFIG.MAX_POINTS;

    track.confidence = candidate.confidence;

    track.lastAISeen = candidate.lastAISeen;

    track.lastSeen = now;

 track.state = "detected";

// 僅在正常追蹤且外觀可信時更新記憶。

if (

  !recovering &&

  candidate.appearance &&

  candidate.confidence >= 0.65 &&

  protectedPoints.length >= 6

) {

  const similarity = track.appearance

    ? compareAppearance(

        track.appearance,

        candidate.appearance

      )

    : 1;

  if (similarity >= 0.85) {

    track.appearance = candidate.appearance;

    track.appearanceUpdatedAt = now;

  }

}

if (recovering) {

  track.reidentifiedAt = now;

  track.reidentificationCount =

    (track.reidentificationCount || 0) + 1;

  track.identitySimilarity =

    compareAppearance(

      track.appearance,

      candidate.appearance

    );

      track.vx = candidate.vx || 0;

      track.vy = candidate.vy || 0;

    }

    usedTracks.add(track.id);

    usedCandidates.add(pair.index);

  }
// V3.5｜跨距離恢復原本作品身分。

recoverLostIdentities(

  candidates,

  usedTracks,

  usedCandidates,

  now

);
  // G｜處理尚未配對的新作品

  const unmatched = candidates.filter(

    (candidate, index) =>

      !usedCandidates.has(index)

  );

  // H｜正常作品快速建立
  // 可疑作品二次確認

  confirmNewCandidates(

    unmatched,

    now

  );

  // I｜回傳追蹤結果

  publish("detections");

}

/*************************************************
 * 15｜更新所有作品
 *************************************************/

function processFrame(message) {

  const startedAt = performance.now();

  const frame = makeFrame(message);

  if (

    previous &&

    (

      previous.width !== frame.width ||

      previous.height !== frame.height

    )

  ) {

    tracks = [];

    history = [];

    previous = null;

  }

  if (previous) {

    for (const track of tracks) {

      if (

        frame.time - track.lastAISeen >

          CONFIG.MAX_AI_AGE

      ) {

        track.state = "occluded";

        continue;

      }

      advanceTrack(track, previous, frame);

    }

  }

  tracks = tracks.filter(track =>

    frame.time - track.lastSeen < CONFIG.HOLD_TIME &&

    frame.time - track.lastAISeen < CONFIG.MAX_AI_AGE

  );

  previous = frame;

  saveHistory(frame);

  publish(

    "frame",

    performance.now() - startedAt

  );

}


/*************************************************
 * 16｜回傳所有作品位置
 *************************************************/

function publish(reason, cost = 0) {

  if (!previous) return;

  const w = previous.width;

  const h = previous.height;

  self.postMessage({

    type: "tracks",

    generation,

    reason,

    frameId: previous.id,

    time: previous.time,

  cost,

diagnostics: {

  rejectedMerges,

  rejectedDuplicates,

  pendingCount: pendingTracks.length,

  replayFailures,

  replayRecoveries,

  missingSourceFrames,

  lastDetectionFrameAge

},

tracks: tracks.map(track => ({

      id: track.id,

      x: track.x / w,

      y: track.y / h,

      width: track.width / w,

      height: track.height / h,

      speed: Math.hypot(

        track.vx / w,

        track.vy / h

      ),

      confidence: track.confidence,

      localConfidence: track.localConfidence,

      featureCount: track.points.length,

      state: track.state,

      lastSeen: track.lastSeen,

      lastAISeen: track.lastAISeen,

     bornAt: track.bornAt,

hasAppearance: Boolean(track.appearance),

reidentifiedAt:

  track.reidentifiedAt || 0,

reidentificationCount:

  track.reidentificationCount || 0,

identitySimilarity:

  track.identitySimilarity || 0

    }))

  });

}


/*************************************************
 * 17｜接收主程式指令
 *************************************************/

self.onmessage = function(event) {

  const message = event.data;

  try {

 if (message.type === "reset") {

  generation = message.generation;

  tracks = [];

  history = [];

  previous = null;

  nextId = 1;

  pendingTracks = [];

  rejectedMerges = 0;

  rejectedDuplicates = 0;

  replayFailures = 0;

  replayRecoveries = 0;

  missingSourceFrames = 0;

  lastDetectionFrameAge = 0;

  return;

}

    if (message.generation !== generation) {

      return;

    }

    if (message.type === "frame") {

      processFrame(message);

    }

    if (message.type === "detections") {

      applyDetections(message);

    }

  } catch (error) {

    self.postMessage({

      type: "error",

      generation,

      message: error.message

    });

  }

};
