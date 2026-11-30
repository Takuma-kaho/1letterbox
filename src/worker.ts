// The Worker's entry points. This is the only file allowed to import from every
// module, so it can wire the parts together and hand them to the entries.
// See docs/04_design/02_internal/00_internal_design.md「3-1. モジュールの分け方」

export default {
  fetch(): Response {
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export { DataStore } from "./store/data-store";
