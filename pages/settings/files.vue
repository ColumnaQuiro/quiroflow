<script setup lang="ts">
// Settings › Archivos is no longer a tab of its own (canvas «Ajustes 10»,
// point 3, 18 Dec 2026). Files that arrived without their content are
// fetched from Importar's table («Traer N», PracticeHub's Archivos step),
// and compression is no longer a button: files from another system are
// compressed as they are imported, and what came in before is compressed in
// the background while Importar is open. Kept as a redirect for bookmarks.
definePageMeta({ redirect: '/settings/import' })
</script>
