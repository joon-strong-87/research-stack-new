import { SOURCES } from './_lib/sources.js';

export default function handler(req, res) {
  res.status(200).json(
    Object.entries(SOURCES).map(([id, s]) => ({ id, label: s.label, ready: s.ready(), note: s.ready() ? s.note() : s.note() }))
  );
}
