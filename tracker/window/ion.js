// Sharper pictures of the Earth, streamed from Cesium ion for whoever has an account there. The account's
// access token comes from the settings. Without one, nothing is asked of Cesium.
//
// The built-in pictures stay underneath. They show wherever a sharper one is missing: while it loads,
// without internet, or when Cesium refuses. After a problem it tries again later.
//
// Not Bing Maps, which Cesium offers too: that may not be combined with other pictures, such as our night
// side, or be used for tracking. See https://cesium.com/learn/ion/content-usage-and-attribution-guide/
// Cesium's terms want its logo on the globe while these pictures are, and their credits within reach of the
// main window. So the logo stays, and the settings page lists the credits, word for word.

const C = Cesium;
const RETRY = 5 * 60 * 1000;
const RELOAD = 60 * 60 * 1000; // when part of a picture failed. Longer, as all of it may count as data again.

const why = (name, code) => ({
  [undefined]: 'Cesium isn\'t answering.',
  401: 'Cesium doesn\'t accept this token. Check that all of it was copied.',
  404: `This Cesium account doesn't have "${name}" yet. Add it from the Asset Depot on Cesium's website.`,
}[code] ?? `Cesium gave an unexpected answer (${code}) for "${name}".`);

/** A credit as a list of { text, url }, because it comes from Cesium as HTML. */
function readCredit(credit) {
  const parts = [];
  const read = (node) => {
    if (node.nodeType === Node.TEXT_NODE || node.tagName === 'IMG') {
      const text = node.data ?? (node.alt || node.title);
      if (text) parts.push({ text, url: node.parentElement.closest('a')?.href });
    } else node.childNodes.forEach(read);
  };
  read(credit.element);
  return parts;
}

export class IonPictures {
  /**
   * `pictures` is a list of { asset, name, above, look }: Cesium's number and name for it, the built-in
   * layer that it goes on top of, and options for the new layer. `onChange` is called when `result` or
   * `shown` changes.
   */
  constructor(layers, pictures, onChange) {
    Object.assign(this, { layers, pictures, onChange });
    this.token = '';
    this.result = null; // { ok, text, credits } for the settings page
  }

  get shown() { return this.pictures.some((p) => p.layer); }

  use(token) {
    if (token === this.token) return;
    this.token = token;
    for (const p of this.pictures) {
      clearTimeout(p.timer);
      p.timer = p.problem = null;
      this.remove(p);
      if (token) this.load(p);
    }
    this.tell();
  }

  remove(picture) {
    if (picture.layer) this.layers.remove(picture.layer);
    picture.layer = null;
  }

  async load(picture) {
    const { token } = this;
    let provider;
    try {
      C.IonImageryProvider._endpointCache = {}; // or it would repeat an earlier failure
      provider = await C.IonImageryProvider.fromAssetId(picture.asset, { accessToken: token });
      // CesiumJS guesses how the picture is laid out when it can't load the description, and gets it wrong.
      if (provider.maximumLevel === undefined) throw new Error('no description');
    } catch (error) {
      if (token === this.token) this.failed(picture, error, RETRY);
      return;
    }
    if (token !== this.token) return;
    provider.errorEvent.addEventListener(({ error }) => {
      // A missing piece is normal: it uses a less detailed one there.
      if (picture.layer?.imageryProvider === provider && error?.statusCode !== 404) this.failed(picture, error, RELOAD);
    });
    this.remove(picture);
    picture.problem = null;
    picture.layer = new C.ImageryLayer(provider, picture.look);
    this.layers.add(picture.layer, this.layers.indexOf(picture.above) + 1);
    this.tell();
  }

  failed(picture, error, wait) {
    picture.problem = why(picture.name, error?.statusCode);
    picture.timer ??= setTimeout(() => { picture.timer = null; this.load(picture); }, wait);
    this.tell();
  }

  tell() {
    const problems = [...new Set(this.pictures.map((p) => p.problem).filter(Boolean))];
    const credits = this.pictures.flatMap((p) => p.layer?.imageryProvider.getTileCredits(0, 0, 0) ?? []);
    const different = [...new Map(credits.map((credit) => [credit.html, credit])).values()];
    this.result = !this.token ? null : {
      ok: !problems.length,
      text: problems.length ? `${problems.join(' ')} The built-in picture is used where needed. It tries again by itself.`
        : this.pictures.every((p) => p.layer) ? 'Using the sharper pictures.' : 'Asking Cesium…',
      credits: different.map(readCredit).filter((parts) => parts.length),
    };
    this.onChange();
  }
}
