// App entry point. The geofencing task must be defined before the app renders so it
// also exists when the phone starts the app in the background to report that a member
// arrived at an event. (Task definitions can't be inside React components.)
import './features/attendance/background';

import 'expo-router/entry';
