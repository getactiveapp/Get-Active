/** Every route in src/app, for expo-router's renderRouter in tests. */
import RootLayout from '@/app/_layout';
import AuthLayout from '@/app/(auth)/_layout';
import AuthCallback from '@/app/(auth)/auth-callback';
import ForgotPassword from '@/app/(auth)/forgot-password';
import SignIn from '@/app/(auth)/sign-in';
import SignUp from '@/app/(auth)/sign-up';
import VerifyEmail from '@/app/(auth)/verify-email';
import Welcome from '@/app/(auth)/welcome';
import AccountStatus from '@/app/account-status';
import ActiveMember from '@/app/active-member';
import EditProfile from '@/app/edit-profile';
import ReviewAccounts from '@/app/review-accounts';
import ReviewApplications from '@/app/review-applications';
import UpdatePassword from '@/app/update-password';
import TabsLayout from '@/app/(tabs)/_layout';
import Events from '@/app/(tabs)/events';
import Home from '@/app/(tabs)/index';
import Profile from '@/app/(tabs)/profile';
import Social from '@/app/(tabs)/social';
import Yard from '@/app/(tabs)/yard';
import HypeMan from '@/app/hype-man';
import Interests from '@/app/interests';
import Member from '@/app/members/[id]';
import NotificationSettings from '@/app/notification-settings';
import Announcements from '@/app/announcements/index';
import Announcement from '@/app/announcements/[id]';
import AdminAnnouncements from '@/app/admin/announcements';
import Notifications from '@/app/notifications';
import Search from '@/app/search';
import EventDetails from '@/app/events/[id]/index';
import EditEvent from '@/app/events/[id]/edit';
import MyEvents from '@/app/events/mine';
import NewEvent from '@/app/events/new';
import ImHere from '@/app/events/[id]/here';
import CheckInArea from '@/app/events/[id]/check-in-area';
import EventAttendance from '@/app/events/[id]/attendance';
import AttendanceHistory from '@/app/attendance';
import ManualCheckIn from '@/app/events/[id]/manual-check-in';
import ReviewManualCheckIns from '@/app/review-manual-check-ins';
import Organizations from '@/app/organizations/index';
import NewOrganization from '@/app/organizations/new';
import OrganizationProfile from '@/app/organizations/[id]/index';
import EditOrganization from '@/app/organizations/[id]/edit';
import OrganizationOfficers from '@/app/organizations/[id]/officers';
import OrganizationAnalytics from '@/app/organizations/[id]/analytics';
import MyAnalytics from '@/app/analytics';
import NewPost from '@/app/posts/new';
import EditPost from '@/app/posts/[id]/edit';
import PostDetails from '@/app/posts/[id]/index';
import SharePost from '@/app/posts/[id]/share';
import Report from '@/app/report';
import Matches from '@/app/friend-finder/index';
import InviteToEvent from '@/app/friend-finder/invite';
import FriendFinderSettings from '@/app/friend-finder/settings';
import NearbyUniversity from '@/app/next-door/[id]';
import NextDoorEvent from '@/app/next-door/events/[id]';
import ManageNearby from '@/app/next-door/manage/index';
import ExternalListing from '@/app/next-door/manage/listing';
import ExternalListings from '@/app/next-door/manage/listings';
import NearbySchool from '@/app/next-door/manage/school';
import BlockedMembers from '@/app/blocked-members';
import ReviewReports from '@/app/review-reports';
import Dashboard from '@/app/(tabs)/dashboard';
import AdminAnalytics from '@/app/admin/analytics';
import AdminModeration from '@/app/admin/moderation';
import AdminMembers from '@/app/admin/members/index';
import AdminMember from '@/app/admin/members/[id]';
import AdminUniversity from '@/app/admin/university';
import AdminEmailRules from '@/app/admin/email-rules';
import AdminEvents from '@/app/admin/events';
import AdminAudit from '@/app/admin/audit';
import AdminAlumni from '@/app/admin/alumni';
import AlumniHub from '@/app/alumni/index';
import AlumniProfile from '@/app/alumni/profile';
import AlumniNetwork from '@/app/alumni/network';
import ActiveAlum from '@/app/alumni/active-alum';

// Without EXPO_PUBLIC_SUPABASE_* the app must start, show a clear setup message,
// and keep the signed-in area behind the auth guard.
export const routes = {
  _layout: RootLayout,
  '(auth)/_layout': AuthLayout,
  '(auth)/welcome': Welcome,
  '(auth)/sign-in': SignIn,
  '(auth)/sign-up': SignUp,
  '(auth)/verify-email': VerifyEmail,
  '(auth)/forgot-password': ForgotPassword,
  '(auth)/auth-callback': AuthCallback,
  'account-status': AccountStatus,
  'update-password': UpdatePassword,
  'edit-profile': EditProfile,
  'active-member': ActiveMember,
  'review-accounts': ReviewAccounts,
  'review-applications': ReviewApplications,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': Home,
  '(tabs)/events': Events,
  '(tabs)/social': Social,
  '(tabs)/yard': Yard,
  '(tabs)/profile': Profile,
  'hype-man': HypeMan,
  notifications: Notifications,
  'notification-settings': NotificationSettings,
  interests: Interests,
  search: Search,
  'members/[id]': Member,
  'events/[id]/index': EventDetails,
  'events/[id]/edit': EditEvent,
  'events/new': NewEvent,
  'events/mine': MyEvents,
  'events/[id]/here': ImHere,
  'events/[id]/check-in-area': CheckInArea,
  'events/[id]/attendance': EventAttendance,
  attendance: AttendanceHistory,
  'events/[id]/manual-check-in': ManualCheckIn,
  'review-manual-check-ins': ReviewManualCheckIns,
  'organizations/index': Organizations,
  'organizations/new': NewOrganization,
  'organizations/[id]/index': OrganizationProfile,
  'organizations/[id]/edit': EditOrganization,
  'organizations/[id]/officers': OrganizationOfficers,
  'organizations/[id]/analytics': OrganizationAnalytics,
  analytics: MyAnalytics,
  'posts/new': NewPost,
  'posts/[id]/edit': EditPost,
  'posts/[id]/index': PostDetails,
  'posts/[id]/share': SharePost,
  report: Report,
  'friend-finder/index': Matches,
  'friend-finder/invite': InviteToEvent,
  'friend-finder/settings': FriendFinderSettings,
  'next-door/[id]': NearbyUniversity,
  'next-door/events/[id]': NextDoorEvent,
  'next-door/manage/index': ManageNearby,
  'next-door/manage/school': NearbySchool,
  'next-door/manage/listings': ExternalListings,
  'next-door/manage/listing': ExternalListing,
  'blocked-members': BlockedMembers,
  'review-reports': ReviewReports,
  '(tabs)/dashboard': Dashboard,
  'admin/analytics': AdminAnalytics,
  'admin/moderation': AdminModeration,
  'admin/members/index': AdminMembers,
  'admin/members/[id]': AdminMember,
  'admin/university': AdminUniversity,
  'admin/email-rules': AdminEmailRules,
  'admin/events': AdminEvents,
  'admin/audit': AdminAudit,
  'admin/alumni': AdminAlumni,
  'alumni/index': AlumniHub,
  'alumni/profile': AlumniProfile,
  'alumni/network': AlumniNetwork,
  'alumni/active-alum': ActiveAlum,
  'announcements/index': Announcements,
  'announcements/[id]': Announcement,
  'admin/announcements': AdminAnnouncements,
};
