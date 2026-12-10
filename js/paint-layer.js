// Rasterises paint outlines in creation order: a newer drop always sits inside
// the outline of any older drop that surrounds it, so painter's order is correct.
// `background`, older paint already held as an image, is stretched over the canvas first.
export function drawPaint(context, drops, scale, background = null) {
  const { canvas } = context;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (background) context.drawImage(background, 0, 0, canvas.width, canvas.height);
  context.setTransform(scale, 0, 0, scale, 0, 0);

  for (const { points, color } of drops) {
    context.beginPath();
    context.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) context.lineTo(points[i], points[i + 1]);
    context.closePath();
    context.fillStyle = color;
    context.fill();
  }
}
