'use strict';

const LIMITS = { title: 200, description: 3500, content: 2000, buttons: 5, options: 25, fields: 20 };

const isUrl = (value) => typeof value === 'string' && /^https?:\/\/\S+$/i.test(value) && value.length <= 512;

function parseColor(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return value;
  const match = typeof value === 'string' && /^#?([0-9a-f]{6})$/i.exec(value.trim());
  return match ? parseInt(match[1], 16) : null;
}

/** Accepts our own shape or a Discord webhook style { content, embeds: [..] }. */
function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RangeError('The JSON must be an object.');
  const embed = Array.isArray(input.embeds) ? input.embeds[0] ?? {} : input;
  if (Array.isArray(input.embeds) && input.embeds.length > 1) throw new RangeError('Send one embed at a time.');
  const out = {};
  const text = (value, key, max) => {
    if (value === undefined || value === null || value === '') return;
    if (typeof value !== 'string') throw new RangeError(`"${key}" must be text.`);
    if (value.length > max) throw new RangeError(`"${key}" can be at most ${max} characters.`);
    out[key] = value;
  };
  text(input.content, 'content', LIMITS.content);
  text(embed.title, 'title', LIMITS.title);
  text(embed.description, 'description', LIMITS.description);

  const color = embed.color ?? input.color;
  if (color !== undefined) {
    out.color = parseColor(color);
    if (out.color === null) throw new RangeError('"color" must look like #5865F2.');
  }
  for (const key of ['thumbnail', 'image']) {
    const value = embed[key]?.url ?? embed[key];
    if (value === undefined || (key === 'thumbnail' && value === false)) { if (value === false) out.thumbnail = false; continue; }
    if (!isUrl(value)) throw new RangeError(`"${key}" must be an http(s) link.`);
    out[key] = value;
  }
  const list = (value, key, max) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > max) throw new RangeError(`"${key}" must be a list of at most ${max}.`);
    return value;
  };
  out.fields = list(embed.fields, 'fields', LIMITS.fields).map((f) => {
    if (typeof f?.name !== 'string' || typeof f?.value !== 'string') throw new RangeError('Each field needs a name and value.');
    return { name: f.name.slice(0, 200), value: f.value.slice(0, 800) };
  });
  const action = (item, key, allowUrl) => {
    if (typeof item?.label !== 'string' || !item.label.trim()) throw new RangeError(`Each of "${key}" needs a label.`);
    const label = item.label.slice(0, 80);
    if (allowUrl && item.url !== undefined) {
      if (!isUrl(item.url)) throw new RangeError('Button links must start with http(s).');
      return { label, url: item.url };
    }
    if (typeof item.reply !== 'string' || !item.reply || item.reply.length > 2000) {
      throw new RangeError(`"${label}" needs a ${allowUrl ? 'url or a reply' : 'reply'} (up to 2000 characters).`);
    }
    return { label, reply: item.reply, ...(item.description && { description: String(item.description).slice(0, 100) }) };
  };
  out.buttons = list(input.buttons, 'buttons', LIMITS.buttons).map((b) => action(b, 'buttons', true));
  out.options = list(input.options, 'options', LIMITS.options).map((o) => action(o, 'options', false));

  const size = [out.title, out.description, ...out.fields.flatMap((f) => [f.name, f.value])].join('').length;
  if (size > 3800) throw new RangeError('The text is too long (3800 characters in total).');
  if (!size && !out.content && !out.image) throw new RangeError('Add a title, description, image or content.');
  return out;
}

const isPlain = (d) => Boolean(d.content) && !d.title && !d.description && !d.image
  && !d.fields.length && !d.buttons.length && !d.options.length;

module.exports = { normalize, parseColor, isUrl, isPlain, LIMITS };
