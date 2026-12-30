import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { RequireAuth, RequireSection } from "./components/RequireAuth";
import NavBar from "./components/NavBar";
import { MotionLayer } from "./components/motion";

import Login from "./pages/Login";
import Register from "./pages/Register";
import Sections from "./pages/Sections";
import Dashboard from "./pages/Dashboard";
import Today from "./pages/Today";
import Timetable from "./pages/Timetable";
import Cancellations from "./pages/Cancellations";
import Members from "./pages/Members";
import NoticeBoard from "./pages/NoticeBoard";
import ExtraLectures from "./pages/ExtraLectures";
import Admin from "./pages/Admin";
import BulkImport from "./pages/BulkImport";
import ChangePassword from "./pages/ChangePassword";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import TimetableImport from "./pages/TimetableImport";
import Assistant from "./pages/Assistant";
import Prep from "./pages/Prep";
import PrepSubject from "./pages/PrepSubject";
import PrepPaper from "./pages/PrepPaper";
import PrepPlan from "./pages/PrepPlan";
import PrepSort from "./pages/PrepSort";

export default function App() {
  const { user } = useAuth();

  return (
    <>
      <MotionLayer />
      <NavBar />
      <Routes>
        {/* Public routes */}
        <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/register" element={user ? <Navigate to="/" replace /> : <Register />} />
        <Route path="/forgot-password" element={user ? <Navigate to="/" replace /> : <ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />

        {/* Authenticated routes */}
        <Route element={<RequireAuth />}>
          {/* Section picker - accessible even without an active section */}
          <Route path="/sections" element={<Sections />} />
          <Route path="/change-password" element={<ChangePassword />} />

          {/* Routes that require an active section */}
          <Route element={<RequireSection />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/today" element={<Today />} />
            <Route path="/prep" element={<Prep />} />
            <Route path="/prep/plan" element={<PrepPlan />} />
            <Route path="/prep/sort/:fileId" element={<PrepSort />} />
            <Route path="/prep/paper/:documentId" element={<PrepPaper />} />
            <Route path="/prep/:subjectId" element={<PrepSubject />} />
            <Route path="/timetable" element={<Timetable />} />
            <Route path="/timetable/upload" element={<TimetableImport />} />
            <Route path="/members" element={<Members />} />
            <Route path="/notices" element={<NoticeBoard />} />
            <Route path="/extra-lectures" element={<ExtraLectures />} />
            <Route path="/cancellations" element={<Cancellations />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/bulk-import" element={<BulkImport />} />
          </Route>
        </Route>

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
