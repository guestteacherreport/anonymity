export type ObjectType = {
  [key: string]: any;
};

export interface DashboardStats {
  totalReports: number;
  positiveReports: number,
  neutralReports: number,
  totalReportsCurrentMonth: number;
  totalReportsLastMonth: number;
  reportsThisWeek: number;
  reportsLastWeek: number;
  negativeReportsCurrentMonth: number;
  negativeReportsLastMonth: number;
  negativeReports: number;
  schoolChange: number;
  totalSchools: number;
  negativeByClassroomBehavior: number;
  negativeByLessonPreparedness: number;
  negativeByStaffFriendliness: number;
  negativeBySchoolCleanliness: number;
  negativeBySupportLevel: number;
}

export type Sentiment = "Positive" | "Negative" | "Neutral";


export interface Report {
  id: string;
  job_id?: string | null;
  feedback_only?: boolean;
  school_name: string;
  grade_level: string;
  teacher_name: string;
  post_as: number;
  created_at: string;
  date_of_assignment?: string | null;
  scheduled_publish_at?: string | null;
  published_at?: string | null;
  approval_date?: string | null;
  rejection_date?: string | null;
  sentiment: Sentiment;
  status: number;
  school_association: string;
  score: number;
  ratings: { label: string; value: number; max: number }[];
  reviewText: string;
  tags: string[];
  your_name: string;
  user_id?: number;
  submitter_name?: string | null;
  submitter_email?: string | null;
  feedback: string;
  classroom_behavior: number;
  lesson_preparedness: number;
  staff_friendliness: number;
  school_cleanliness: number;
  support_level: number;
  // Feature 2.3: version 1 = legacy five questions, 2 = ten new questions.
  rating_version?: number;
  rating_classroom_behavior?: number | null;
  rating_lesson_preparedness?: number | null;
  rating_classroom_management?: number | null;
  rating_classroom_tidiness?: number | null;
  rating_student_engagement?: number | null;
  rating_staff_friendliness?: number | null;
  rating_school_cleanliness?: number | null;
  rating_support_level?: number | null;
  rating_school_leadership?: number | null;
  rating_welcoming_school_environment?: number | null;
  rating_teacher_average?: number | string | null;
  rating_school_average?: number | string | null;
  rating_aggregated_at?: string | null;
  rating_aggregation_attempts?: number | null;
  rating_aggregation_last_attempt_at?: string | null;
  // Admin-only: readable reason the latest AI summary attempt failed (null = none).
  ai_summary_school_error?: string | null;
  ai_summary_teacher_error?: string | null;
  ai_summary_failed_at?: string | null;
  return_to_school: number;
  school_comment: string;
  return_to_teacher: number;
  teacher_comment: string;
}
