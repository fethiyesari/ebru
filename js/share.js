// Sharing a finished print. Instagram has no way in from the web, so a story is a
// picture handed to the device's share sheet; the other networks take a link.
const SHARE_TITLE = 'Ebru';
const SHARE_TEXT = 'I marbled this sheet of ebru in my browser. Try it yourself:';

export const shareMessage = (url) => `${SHARE_TEXT} ${url}`;

// Pages that open a post with the message filled in. None of them can take a picture.
const NETWORK_LINKS = {
  whatsapp: (url) => `https://wa.me/?text=${encodeURIComponent(shareMessage(url))}`,
  x: (url) => `https://x.com/intent/post?text=${encodeURIComponent(SHARE_TEXT)}&url=${encodeURIComponent(url)}`,
  facebook: (url) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
};

export function networkLink(network, url) {
  const link = NETWORK_LINKS[network];
  if (!link) throw new Error(`Unknown network: ${network}`);
  return link(url);
}

const canShareFiles = (files) => Boolean(navigator.canShare?.({ files }));

// Hands the story picture to the share sheet, where Instagram offers to add it to a
// story. Where files cannot be shared it is downloaded instead, to post from a phone.
// Resolves to 'shared' or 'downloaded'; rejects with an AbortError when the person
// closes the share sheet.
export async function shareStory({ story, fileName }) {
  const file = new File([story], `${fileName}-story.jpg`, { type: 'image/jpeg' });
  if (canShareFiles([file])) {
    await navigator.share({ files: [file] });
    return 'shared';
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  return 'downloaded';
}

// `image` is the print as a JPEG blob; `png` makes a PNG copy, which is what clipboards
// take. Resolves to 'shared', 'copied-image' or 'copied-link'; rejects with an
// AbortError when the person closes the share sheet.
export async function shareSheet({ image, png, fileName, url }) {
  const text = shareMessage(url);
  const file = new File([image], `${fileName}.jpg`, { type: 'image/jpeg' });
  if (canShareFiles([file])) {
    await navigator.share({ files: [file], title: SHARE_TITLE, text });
    return 'shared';
  }
  if (navigator.clipboard?.write && window.ClipboardItem) {
    try {
      const textBlob = new Blob([text], { type: 'text/plain' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png(), 'text/plain': textBlob })]);
      return 'copied-image';
    } catch (error) {
      console.warn(error);
    }
  }
  await navigator.clipboard.writeText(text);
  return 'copied-link';
}

// A story is 1080 × 1920, and Instagram covers about 250 px at the top and bottom with
// its own bars, so everything sits between them. Links in story text cannot be
// tapped, so the address is written on the picture itself.
const STORY_WIDTH = 1080;
const STORY_HEIGHT = 1920;
const STORY_PRINT_WIDTH = 800;
const STORY_PRINT_TOP = 330;
const STORY_INK = '#efe6d6';
const STORY_MUTED = '#a89a86';
const STORY_ACCENT = '#d4a72c';
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export function drawStory(print, url) {
  const canvas = document.createElement('canvas');
  canvas.width = STORY_WIDTH;
  canvas.height = STORY_HEIGHT;
  const context = canvas.getContext('2d');
  const background = context.createLinearGradient(0, 0, 0, STORY_HEIGHT);
  background.addColorStop(0, '#2a241e');
  background.addColorStop(1, '#1c1814');
  context.fillStyle = background;
  context.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);

  const center = STORY_WIDTH / 2;
  context.textAlign = 'center';
  context.fillStyle = STORY_INK;
  context.font = `64px ${SERIF}`;
  context.fillText('Ebru', center, 270);

  const height = (STORY_PRINT_WIDTH * print.height) / print.width;
  const left = (STORY_WIDTH - STORY_PRINT_WIDTH) / 2;
  context.save();
  context.shadowColor = 'rgb(0 0 0 / 0.55)';
  context.shadowBlur = 48;
  context.shadowOffsetY = 18;
  context.drawImage(print, left, STORY_PRINT_TOP, STORY_PRINT_WIDTH, height);
  context.restore();

  const below = STORY_PRINT_TOP + height;
  context.fillStyle = STORY_ACCENT;
  context.fillRect(center - 40, below + 55, 80, 3);
  context.fillStyle = STORY_INK;
  context.font = `italic 68px ${SERIF}`;
  context.fillText('Try it yourself', center, below + 145);
  context.fillStyle = STORY_MUTED;
  context.font = `38px ${SANS}`;
  context.fillText(url.replace(/^https?:\/\//, '').replace(/\/$/, ''), center, below + 205);
  return canvas;
}
