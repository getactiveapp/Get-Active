// App entry point. The geofencing task must be defined before the app renders so it
// also exists when the phone starts the app in the background to report that a member
// arrived at an event. (Task definitions can't be inside React components.)
import './features/attendance/background';

// Keep Android phones upright; Android tablets, iPads, and the web are left free to rotate.
// iOS phones are locked by Info.plist. Failures are logged inside.
import { applyStartupOrientationPolicy } from './lib/orientation-lock';
import 'expo-router/entry';

void applyStartupOrientationPolicy();
