<h1 align="center">Ebru</h1>

<p align="center">
  <strong>Turkish paper marbling, in your browser.</strong><br>
  Float paint on water, shape it with an awl and a comb, then lay a sheet of paper on the tank and lift your print.
</p>

<p align="center">
  <a href="https://fethiyesari.github.io/ebru/"><strong>Open the studio</strong></a>
  &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a>
  &nbsp;·&nbsp;
  <a href="#running-locally">Run it locally</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-c9a227" alt="MIT license">
  <img src="https://img.shields.io/badge/dependencies-none-3d5a8a" alt="No dependencies">
  <img src="https://img.shields.io/badge/rendering-WebGL-b4432f" alt="WebGL">
</p>

<p align="center">
  <img src="docs/screenshot.jpg" alt="The Ebru studio: a marbling tank full of indigo, ochre, rose and white paint with a paper roll above it, and a panel of paint jars and tools beside it" width="820">
</p>

## About ebru

Ebru is the centuries-old Turkish art of marbling. Pigments are sprinkled onto a tray of thickened water, where they float and spread. The artist then draws them into shapes with a horsehair brush, an awl and a comb. Finally a sheet of paper is laid on the surface for a moment and lifted away, carrying the pattern with it. Every sheet is a one-off: the pattern on the water is gone once it is printed.

This project recreates that ritual as faithfully as a screen allows: the drops falling and spreading, paint flowing around the tools, and the paper being unrolled, soaked and turned over.

<p align="center">
  <img src="docs/demo.gif" alt="Paint drops falling onto the water and spreading, a comb pulled down through them, a sheet unrolled over the tank and turned over to show the print, then crumpled and thrown away" width="320">
</p>

## Prints from the studio

Each of these was made with the tools in the app and saved straight from the print screen.

<p align="center">
  <img src="docs/prints.jpg" alt="Three marbled prints: red poppies on a green stone ground; flowing waves of indigo, ochre and rose; and rows of indigo, ochre and red drops pulled into a gelgit pattern" width="820">
</p>

<p align="center">
  <em>Gelincik</em> (poppies) on a stone ground &nbsp;·&nbsp; a wave pattern drawn with the awl &nbsp;·&nbsp; <em>gelgit</em>, rows of drops pulled through with the awl
</p>

## In the studio

| Tool | Traditional name | Use |
|---|---|---|
| Brush | *fırça* | Hold on the water to sprinkle many small drops, like flicking a loaded brush against your finger |
| Drop | | Click to place a single drop |
| Awl | *bız* | Drag to draw the paint into lines, petals and curls |
| Comb | *tarak* | Drag a row of tines through the paint for combed patterns; a preview shows its direction |

The slider sets the drop size, the awl's stroke width or the comb's tine spacing, depending on the tool.

- **Paint jars.** Eight earth and mineral colours, each in its own jar with a brush resting in it.
- **Paper roll.** Click the roll above the tank to pull a sheet over the water. It settles, soaks up the paint and is turned over to reveal the print: a mirror image of the tank, as on real ebru paper.
- **Keep or discard.** Save the print as PNG or JPG, or crumple it up and throw it away.
- **Share.** Add the print to an Instagram story (on a phone, through the share sheet; on a computer the story picture is saved), send it on WhatsApp, X or Facebook, or hand it to any other app. Every share invites others to try the studio.
- **Clean tank.** Clearing draws a strip of newspaper across the surface, the way marblers skim their trays.
- **Undo and redo.** **Ctrl/Cmd + Z** and **Ctrl/Cmd + Y** step through everything, including taking a print.

A good first sheet is a *battal* ground: cover the tank with drops of three or four colours, pull the comb through once, and take a print.

## How it works

The paint is not made of pixels. Every drop is a polygon floating on the surface, and every tool moves its outline using an exact model of the flow. Edges therefore stay crisp however far the paint is stretched.

- **Drops.** A new drop of radius *r* landing at *C* pushes every point *P* outward so that |P′ − C|² = |P − C|² + r². Water is incompressible, so the area of the paint is preserved, and older colours thin into rings around new ones, just as they do in a real tray.
- **Awl and comb.** A moving tine drags the water with a divergence-free flow, the curl of a Gaussian stream function. Paint under the tip travels with it and the paint beside it flows back around. A comb is a row of such tines.
- **Refinement.** As outlines stretch into threads, points are added where edges grow long and removed where they bunch up.
- **Baking.** Each pass of the comb multiplies the number of points, so once the outlines pass 150,000 points they are baked into an image on the GPU. From then on every tool moves that image through the inverse of its flow, at a cost that depends on the area it reaches rather than on how intricate the pattern has become. Paint added afterwards starts out as outlines again, on top.

The water, its ripples and the falling drops are drawn by a WebGL shader. The paint jars are ray-marched in a second shader. A finished print gets the soft bleed, uneven absorption and fibres of handmade paper, and now and then a small air bubble, as real sheets do.

The marbling model follows Aubrey Jaffer's [*Mathematical Marbling*](https://people.csail.mit.edu/jaffer/Marbling/) and Lu, Jaffer et al., *Mathematical Marbling*, IEEE Computer Graphics and Applications, 2012.

## Running locally

There is no build step and there are no dependencies. Serve the folder with any static file server:

```sh
python -m http.server 5173
```

Then open <http://localhost:5173>. A browser with WebGL is required.

The tests use Node.js 22 or newer:

```sh
npm test
```

## Project layout

```
index.html            the studio page
css/style.css         layout and controls
js/main.js            input, tools, undo and the frame loop
js/marbling.js        the flow models: drops, awl, comb, refinement
js/simulation.js      drops falling, spreading and being moved over time
js/baked-paint.js     baking heavy paint into a GPU image, and saving it for undo
js/raster-paint.js    the baked image and the flows applied to it (raster-shaders.js)
js/snapshot-worker.js compressing saved images off the page
js/water-renderer.js  WebGL water, ripples and falling drops (shaders.js)
js/shelf-renderer.js  the paint jars (jar-shader.js)
js/comb-preview.js    the comb drawn over the water before and while it is pulled
js/paper-transfer.js  unrolling, laying and turning over the sheet
js/print.js           the finished sheet, rendered for saving
js/share.js           sharing a print: story picture, network links, share sheet
js/sheet-exit.js      crumpling and tossing, or sliding away a saved sheet
js/skim.js            the newspaper strip that clears the tank
tests/                node:test suites for the models
```

## License

[MIT](LICENSE) © fethiyesari
