const palettes = [
  ["#ff4fa3", "#7a2cff", "#24d6d1", "#ffe24c", "#18102f"],
  ["#ff7b35", "#f7cf46", "#20a58f", "#244caa", "#142d2a"],
  ["#32c7ff", "#e946a7", "#7c3cff", "#ffde59", "#101a52"],
  ["#a34df0", "#e85a9d", "#f4bb42", "#3ac7bd", "#20103f"],
];

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    let value = Math.imul(seed ^ seed >>> 15, 1 | seed);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function sketchLine(context, x1, y1, x2, y2, color, width, wobble, random) {
  context.strokeStyle = color;
  context.lineWidth = width;
  context.lineCap = "round";
  for (let pass = 0; pass < 2; pass += 1) {
    const drift = () => (random() - 0.5) * wobble;
    context.beginPath();
    context.moveTo(x1 + drift(), y1 + drift());
    context.bezierCurveTo(
      x1 + (x2 - x1) * 0.33 + drift(),
      y1 + (y2 - y1) * 0.33 + drift(),
      x1 + (x2 - x1) * 0.66 + drift(),
      y1 + (y2 - y1) * 0.66 + drift(),
      x2 + drift(),
      y2 + drift(),
    );
    context.stroke();
  }
}

function drawBackdrop(canvas, index, elapsed) {
  const context = canvas.getContext("2d");
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  const pixelWidth = Math.max(1, Math.round(width * ratio));
  const pixelHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const colors = palettes[index % palettes.length];
  const random = mulberry32(8800 + index * 997 + Math.floor(elapsed / 900));
  const sway = Math.sin(elapsed / 2100 + index) * width * 0.035;
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, colors[4]);
  gradient.addColorStop(0.48, colors[1]);
  gradient.addColorStop(1, colors[0]);
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  if (index === 3) {
    const columns = 10;
    const rows = 15;
    const cellWidth = width / columns;
    const cellHeight = height / rows;
    const wave = elapsed / 1050;
    context.fillStyle = "#f7edcf";
    context.fillRect(0, 0, width, height);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const y0 = row * cellHeight;
        const y1 = (row + 1) * cellHeight;
        const bend0 = Math.sin(row * 0.72 + wave) * width * 0.035;
        const bend1 = Math.sin((row + 1) * 0.72 + wave) * width * 0.035;
        const pinch0 = 1 - Math.abs(y0 / height - 0.5) * 0.13;
        const pinch1 = 1 - Math.abs(y1 / height - 0.5) * 0.13;
        const x0 = (column * cellWidth - width / 2) * pinch0 + width / 2 + bend0;
        const x1 = ((column + 1) * cellWidth - width / 2) * pinch0 + width / 2 + bend0;
        const x2 = ((column + 1) * cellWidth - width / 2) * pinch1 + width / 2 + bend1;
        const x3 = (column * cellWidth - width / 2) * pinch1 + width / 2 + bend1;
        context.beginPath();
        context.moveTo(x0, y0);
        context.lineTo(x1, y0);
        context.lineTo(x2, y1);
        context.lineTo(x3, y1);
        context.closePath();
        context.fillStyle = (row + column) % 2
          ? "#171220"
          : (row + column) % 4 === 0 ? "#9d48c7" : "#f7edcf";
        context.fill();
      }
    }

    context.save();
    context.translate(width * 0.5, height * 0.48);
    context.rotate(Math.sin(wave * 0.42) * 0.06);
    context.globalAlpha = 0.7;
    for (let diamond = 1; diamond <= 8; diamond += 1) {
      const size = diamond * Math.min(width, height) * 0.085;
      context.strokeStyle = diamond % 2 ? "#f2b84b" : "#b54bd5";
      context.lineWidth = diamond % 3 === 0 ? 5 : 2;
      context.strokeRect(-size / 2, -size / 2, size, size);
    }
    context.restore();

    context.globalAlpha = 0.24;
    context.fillStyle = "#fff";
    for (let fleck = 0; fleck < 55; fleck += 1) {
      context.fillRect(random() * width, random() * height, random() * 2 + 0.5, random() * 2 + 0.5);
    }
    context.globalAlpha = 1;
    return;
  }

  context.globalAlpha = 0.32;
  for (let ring = 0; ring < 7; ring += 1) {
    context.strokeStyle = colors[(ring + 2) % 4];
    context.lineWidth = 2 + ring % 3;
    context.beginPath();
    context.ellipse(
      width * 0.18 + sway,
      height * 0.32,
      width * (0.18 + ring * 0.07),
      height * (0.1 + ring * 0.055),
      -0.55 + Math.sin(elapsed / 3200) * 0.08,
      0,
      Math.PI * 2,
    );
    context.stroke();
  }

  context.globalAlpha = 0.58;
  for (let line = -4; line < 13; line += 1) {
    const offset = line * width * 0.13 + (elapsed / 45) % (width * 0.13);
    sketchLine(
      context,
      offset - width * 0.8,
      height * 1.1,
      offset + width * 0.4,
      -height * 0.1,
      colors[(line + 20) % 4],
      line % 3 === 0 ? 7 : 3,
      9,
      random,
    );
  }

  context.globalAlpha = 0.72;
  for (let shape = 0; shape < 13; shape += 1) {
    const angle = elapsed / (2400 + shape * 90) + shape * 2.17 + index;
    const x = width * (0.5 + Math.cos(angle) * (0.22 + random() * 0.3));
    const y = height * (0.48 + Math.sin(angle * 0.8) * (0.2 + random() * 0.26));
    const radius = 3 + random() * 12;
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    context.strokeStyle = colors[shape % 4];
    context.fillStyle = `${colors[(shape + 1) % 4]}55`;
    context.lineWidth = 2.5;
    context.beginPath();
    if (shape % 3 === 0) {
      for (let point = 0; point < 10; point += 1) {
        const pointRadius = point % 2 ? radius * 0.45 : radius;
        const pointAngle = -Math.PI / 2 + point * Math.PI / 5;
        context.lineTo(Math.cos(pointAngle) * pointRadius, Math.sin(pointAngle) * pointRadius);
      }
      context.closePath();
    } else {
      context.rect(-radius, -radius, radius * 2, radius * 2);
    }
    context.fill();
    context.stroke();
    context.restore();
  }

  context.globalAlpha = 0.24;
  context.fillStyle = "#fff";
  for (let fleck = 0; fleck < 70; fleck += 1) {
    context.fillRect(random() * width, random() * height, random() * 2 + 0.5, random() * 2 + 0.5);
  }
  context.globalAlpha = 1;
}

const canvases = [...document.querySelectorAll(".avatar-cell")].map((cell, index) => {
  const canvas = document.createElement("canvas");
  canvas.className = "sketch-backdrop";
  canvas.setAttribute("aria-hidden", "true");
  cell.prepend(canvas);
  return { canvas, index };
});

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let lastFrame = 0;
function animate(timestamp) {
  if (timestamp - lastFrame > 48 || !lastFrame) {
    for (const { canvas, index } of canvases) drawBackdrop(canvas, index, reducedMotion ? 0 : timestamp);
    lastFrame = timestamp;
  }
  if (!reducedMotion) requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
