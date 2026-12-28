// The web's directive (plugins/backdrop-close.ts), which AppSheet and the
// shared dialogs use. The app only runs the plugins in this folder, so without
// this line Vue ignored it and a tap outside a sheet did nothing.
import backdropClose from '../../plugins/backdrop-close'

export default backdropClose
