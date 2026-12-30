import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { analyzeReport } from "@/lib/analyze-report";
import { sendFeedbackOnlyNotification, sendGuestTeacherReportNotification } from "@/lib/email";
import { getAppUrl } from "@/lib/app-url";
import { requireSession } from "@/lib/apiAuth";
import {
  classifySubmission,
  FEEDBACK_ONLY_DAILY_LIMIT,
  FEEDBACK_ONLY_LIMIT_MESSAGE,
  startOfUtcDay,
} from "@/lib/feedbackOnly";
import {
  isStaleRatingPayload,
  parsePositiveId,
  RATING_VERSION_CURRENT,
  ratingsToColumns,
  SCHOOL_NOT_FOUND_MESSAGE,
  STALE_FORM_MESSAGE,
  TEACHER_NOT_FOUND_MESSAGE,
  validateRatings,
} from "@/lib/reviewQuestions";
import { checkAssignmentDate, isPastYearAssignment, listSchoolYears } from "@/lib/schoolYearRecords";
import { findMemberByName, hasMembership } from "@/lib/reportTeacher";

export async function POST(req: Request) {
  try {
    const auth = await requireSession();
    if (auth.response) return auth.response;

    // The report owner always comes from the verified session - any user_id
    // in the request body is ignored so a report can't be filed as someone
    // else.
    const user_id = Number(auth.session.user.id);

    const body = await req.json();

    const {
      schoolName,
      schoolId,
      teacherId,
      teacherName,
      date,
      gradeLevel,
      ratings,
      feedback,
      selectedTags,
      returnToSchool,
      returnToTeacher,
      schoolComment,
      teacherComment,
      postAs,
      yourName,
      schoolAssociation,
      city,
      publishImmediately,
      publishDelayDays,
      jobId,
    } = body;

    // ── Feature 2.3 validation ────────────────────────────────────────────
    // Everything here runs before any further database lookup, the AI calls
    // or the insert, so a rejected request writes nothing and costs nothing.
    // `sentiments` from the client is intentionally ignored: new-format
    // reports don't get a legacy-style sentiment value.

    // 1. An old cached form (five questions, no ratingVersion).
    if (isStaleRatingPayload(body)) {
      return NextResponse.json(
        { error: "FORM_OUTDATED", message: STALE_FORM_MESSAGE },
        { status: 409 }
      );
    }

    // 2. All ten answers are mandatory - for feedback-only reports too.
    const ratingCheck = validateRatings(ratings);
    if (!ratingCheck.ok) {
      return NextResponse.json(
        { error: "INVALID_RATINGS", message: ratingCheck.message, field: ratingCheck.field },
        { status: 400 }
      );
    }

    // 3. The school must exist (the form always sends one chosen from the list).
    const validSchoolId = parsePositiveId(schoolId);
    if (validSchoolId === null) {
      return NextResponse.json(
        { error: "SCHOOL_NOT_FOUND", message: SCHOOL_NOT_FOUND_MESSAGE, field: "schoolId" },
        { status: 400 }
      );
    }

    const { data: schoolRow, error: schoolLookupError } = await supabase
      .from("schools")
      .select("id")
      .eq("id", validSchoolId)
      .maybeSingle();

    if (schoolLookupError) {
      return NextResponse.json({ error: schoolLookupError.message }, { status: 500 });
    }

    if (!schoolRow) {
      return NextResponse.json(
        { error: "SCHOOL_NOT_FOUND", message: SCHOOL_NOT_FOUND_MESSAGE, field: "schoolId" },
        { status: 400 }
      );
    }

    // 4. School-year rule for the Date of Assignment (no effect until school
    //    years are set up). The submission date plays no part.
    const schoolYears = await listSchoolYears(supabase);
    if (!schoolYears.ok) {
      return NextResponse.json(
        { error: schoolYears.message, message: "We couldn't check the school year, so nothing was saved. Please try again." },
        { status: schoolYears.status }
      );
    }
    const assignment = checkAssignmentDate(date, schoolYears.value);
    if (!assignment.ok) {
      return NextResponse.json(
        { error: "INVALID_ASSIGNMENT_DATE", message: assignment.message, field: "date" },
        { status: 400 }
      );
    }

    // Today's roster is evidence for the current year and for a later year that
    // has been added but not rolled into yet (its dates have begun, and nobody
    // is recorded for it until the rollover). It proves nothing about an earlier
    // year.
    const currentYear = schoolYears.value.find((y) => y.is_current) ?? null;
    const useCurrentRoster = !assignment.initialized || !isPastYearAssignment(date, currentYear);

    // 5. A supplied teacherId must reference an existing teacher (there is no
    //    foreign key, so a deleted or stale id would otherwise save a report
    //    that can never reach any teacher rating). A custom typed name without
    //    an id is unaffected.
    let validTeacherId: number | null = null;
    // Selected a teacher whose place at this school in that year isn't
    // recorded: the report keeps the name and is not linked to any teacher.
    let unverifiedTeacherName: string | null = null;
    if (teacherId) {
      validTeacherId = parsePositiveId(teacherId);
      let teacher: { id: number; name?: string; school_id?: number | string | null } | null = null;

      if (validTeacherId !== null) {
        const { data: teacherRow, error: teacherLookupError } = await supabase
          .from("teachers")
          .select("id, name, school_id")
          .eq("id", validTeacherId)
          .maybeSingle();

        if (teacherLookupError) {
          return NextResponse.json({ error: teacherLookupError.message }, { status: 500 });
        }
        teacher = teacherRow;
      }

      if (validTeacherId === null || !teacher) {
        return NextResponse.json(
          { error: "TEACHER_NOT_FOUND", message: TEACHER_NOT_FOUND_MESSAGE, field: "teacherId" },
          { status: 400 }
        );
      }

      // The teacher must belong to the selected school: today where today's
      // roster counts, otherwise as recorded for that year.
      const atSchoolNow = Number(teacher.school_id) === validSchoolId;
      let linked = atSchoolNow && useCurrentRoster;

      if (!linked && assignment.initialized) {
        const membership = await hasMembership(supabase, validTeacherId, validSchoolId, assignment.yearId);
        if (!membership.ok) {
          return NextResponse.json({ error: "Failed to check the teacher" }, { status: 500 });
        }
        linked = membership.member;
        if (!linked && atSchoolNow) {
          unverifiedTeacherName = teacher.name ?? null;
          validTeacherId = null;
          linked = true;
        }
      }

      if (!linked) {
        return NextResponse.json(
          {
            error: "TEACHER_NOT_AT_SCHOOL",
            message: "That teacher isn't listed at the selected school. Please choose the teacher again.",
            field: "teacherId",
          },
          { status: 400 }
        );
      }
    }

    // Normal Job ID report, or private feedback-only submission ("I don't
    // have a Job ID"). Feedback-only requires the guest_teacher role and an
    // empty Job ID; anything else keeps the Job ID required.
    const kind = classifySubmission({ feedbackOnly: body.feedbackOnly, jobId }, auth.session.user.role);

    if (!kind.ok) {
      return NextResponse.json(
        { error: kind.error, message: kind.message, ...(kind.field ? { field: kind.field } : {}) },
        { status: kind.status }
      );
    }

    const feedbackOnly = kind.feedbackOnly;
    const trimmedJobId = kind.jobId;

    if (feedbackOnly) {
      // Daily limit for feedback-only submissions (normal reports are not
      // counted). The database trigger re-checks this under a lock, so this
      // is only for a clean error in the common case.
      const { count: todayCount, error: countError } = await supabase
        .from("reports")
        .select("id", { count: "exact" })
        .eq("user_id", user_id)
        .eq("feedback_only", true)
        .gte("created_at", startOfUtcDay().toISOString())
        .limit(0);

      if (countError) {
        return NextResponse.json({ error: countError.message }, { status: 500 });
      }

      if ((todayCount ?? 0) >= FEEDBACK_ONLY_DAILY_LIMIT) {
        return NextResponse.json(
          { error: "Daily feedback limit reached", message: FEEDBACK_ONLY_LIMIT_MESSAGE },
          { status: 429 }
        );
      }
    }

    // Fast-path duplicate check. The unique index on reports.job_id is the
    // authoritative guard against a race between two concurrent requests
    // for the same Job ID - this check just gives a clean error for the
    // common case without waiting on that race.
    const { data: existingReport, error: existingReportError } = trimmedJobId
      ? await supabase
          .from("reports")
          .select("id")
          .eq("job_id", trimmedJobId)
          .maybeSingle()
      : { data: null, error: null };

    if (existingReportError) {
      return NextResponse.json(
        { error: existingReportError.message },
        { status: 500 }
      );
    }

    if (existingReport) {
      return NextResponse.json(
        {
          error: "Job ID already used",
          message: "A report has already been submitted for this Job ID.",
          field: "jobId",
        },
        { status: 409 }
      );
    }

    // Feedback-only submissions are never published, so they have no
    // publishing preference.
    const shouldDelayPublishing = !feedbackOnly && (publishImmediately == 0);
    const delayDays = shouldDelayPublishing ? Number(publishDelayDays) : 0;

    if (shouldDelayPublishing && (!Number.isInteger(delayDays) || delayDays < 1)) {
      return NextResponse.json({ error: "A valid publishing delay is required" }, { status: 400 });
    }

    // AI analysis runs BEFORE anything is written (including a new teacher
    // record), so if it fails the request leaves no trace: no report, no teacher.
    // The response says nothing about the report's content.
    let aiReportAnalysis;
    try {
      aiReportAnalysis = await analyzeReport({
        ratings: ratingCheck.ratings,
        feedback,
        selectedTags,
        returnToSchool,
        returnToTeacher,
        schoolComment,
        teacherComment
      });
    } catch (analysisError) {
      console.error(
        "Report analysis failed:",
        analysisError instanceof Error ? analysisError.message : "unknown error"
      );
      return NextResponse.json(
        {
          error: "ANALYSIS_UNAVAILABLE",
          message:
            "We couldn't analyze your report right now, so it was not submitted. Nothing was saved. Please try again in a few minutes.",
        },
        { status: 503 }
      );
    }

    // Resolve the teacher: use the selected teacherId if one came from the
    // dropdown, otherwise treat teacherName as a custom entry - reuse a
    // matching teacher at this school if one already exists (case-insensitive),
    // or create a new teacher record for it.
    let resolvedTeacherId = validTeacherId;
    const trimmedTeacherName = typeof teacherName === "string" ? teacherName.trim() : "";

    // A typed name (not a teacher picked from the list).
    const typedName = teacherId ? "" : trimmedTeacherName;

    // Two teachers answer to this name: the report keeps it and links nobody.
    let ambiguousName = false;

    // Set up: first whoever is recorded at this school in the report's year.
    if (typedName && assignment.initialized) {
      const member = await findMemberByName(supabase, typedName, validSchoolId, assignment.yearId);
      if (!member.ok) {
        return NextResponse.json({ error: "Failed to check the teacher" }, { status: 500 });
      }
      resolvedTeacherId = member.teacherId;
      ambiguousName = member.ambiguous;
    }

    // Matched against, or added to, the current roster only where it counts
    // (see useCurrentRoster). For an earlier year the typed name is kept on the
    // report and no teacher is linked or created.
    if (!resolvedTeacherId && !ambiguousName && typedName && useCurrentRoster) {
      const escapedTeacherName = typedName.replace(/[%_\\]/g, (match) => `\\${match}`);

      const { data: sameName, error: existingTeacherError } = await supabase
        .from("teachers")
        .select("id")
        .eq("school_id", validSchoolId)
        .ilike("name", escapedTeacherName)
        .limit(2);

      if (existingTeacherError) {
        return NextResponse.json({ error: existingTeacherError.message }, { status: 500 });
      }

      if (sameName?.length === 1) {
        resolvedTeacherId = sameName[0].id;
      } else if (sameName?.length) {
        // Two of that name on the roster: link and create nobody.
      } else if (!feedbackOnly) {
        // Private feedback must never create a (public) teacher profile - it
        // keeps the typed name in teacher_name only.
        const { data: newTeacher, error: newTeacherError } = await supabase
          .from("teachers")
          .insert({ name: typedName, school_id: validSchoolId, status: 1 })
          .select("id")
          .single();

        if (newTeacherError) {
          return NextResponse.json({ error: newTeacherError.message }, { status: 500 });
        }

        resolvedTeacherId = newTeacher.id;
      }
    }

    const createdDate = new Date().toISOString();

    const scheduledPublishAt = new Date(createdDate);
    scheduledPublishAt.setUTCDate(
      scheduledPublishAt.getUTCDate() + delayDays
    );

    // Insert into Supabase
    const { data, error } = await supabase
      .from("reports")
      .insert([
        {
          user_id: user_id,
          job_id: trimmedJobId,
          feedback_only: feedbackOnly,
          city,
          school_name: schoolName,

          school_id: validSchoolId,

          teacher_id: resolvedTeacherId,

          teacher_name: teacherName || unverifiedTeacherName,

          date_of_assignment: date,

          grade_level: gradeLevel,

          // Feature 2.3: new-format report. The ten answers go in the new
          // rating_* columns; the five legacy columns are never written (they
          // stay null) and Teacher / School Rating are generated by the
          // database from the answers.
          rating_version: RATING_VERSION_CURRENT,
          ...ratingsToColumns(ratingCheck.ratings),

          feedback,

          // JSONB column
          tags: selectedTags || [],

          // 1 = Yes
          // 2 = No
          // 3 = Maybe/Not Sure
          return_to_school:
            returnToSchool === "yes"
              ? 1
              : returnToSchool === "no"
                ? 2
                : 3,

          return_to_teacher:
            returnToTeacher === "yes"
              ? 1
              : returnToTeacher === "no"
                ? 2
                : 3,

          school_comment: schoolComment,

          teacher_comment: teacherComment,

          // 1 = Anonymous
          // 2 = Public
          post_as:
            postAs === "anonymous"
              ? 1
              : 2,

          your_name:
            postAs !== "anonymous"
              ? yourName
              : "anonymous",

          school_association: schoolAssociation,

          AI_sentiment: aiReportAnalysis.sentiment,

          AI_riskLevel: aiReportAnalysis.risk_level,

          // Strengths / issues are no longer generated or stored for new reports
          // (their columns are nullable and stay NULL).

          publish: feedbackOnly ? 0 : publishImmediately,
          publish_delay_days: delayDays,
          created_at: createdDate,
          scheduled_publish_at: feedbackOnly ? null : scheduledPublishAt.toISOString(),
        },
      ])
      .select();

    if (error) {
      console.error("Supabase Error:", error);

      // 23505 = unique_violation. Catches the race where two requests for
      // the same Job ID pass the pre-check above at the same time - the
      // database's unique index on reports.job_id is the final guard.
      // GTF01 = feedback-only daily limit, raised by the reports trigger
      // when concurrent requests race past the count above.
      if (error.code === "GTF01") {
        return NextResponse.json(
          { error: "Daily feedback limit reached", message: FEEDBACK_ONLY_LIMIT_MESSAGE },
          { status: 429 }
        );
      }

      if (error.code === "23505") {
        return NextResponse.json(
          {
            error: "Job ID already used",
            message: "A report has already been submitted for this Job ID.",
            field: "jobId",
          },
          { status: 409 }
        );
      }

      return NextResponse.json(
        {
          error: error.message,
        },
        {
          status: 500,
        }
      );
    }
  

      const { data: admins, error: adminsError } = await supabase
        .from("users")
        .select("email")
        .eq("role", "admin");

      if (adminsError) {
        console.error("Unable to look up super admins:", adminsError);
      } else {
        const recipients = admins
          .map((admin) => admin.email)
          .filter((email): email is string => Boolean(email));

        if (recipients.length > 0) {
          try {
            // Feedback-only gets its own "not for publication" email instead
            // of the normal awaiting-approval notification.
            if (feedbackOnly) {
              await sendFeedbackOnlyNotification(
                recipients,
                `${getAppUrl(req)}/admin/reports?type=feedback`
              );
            } else {
              await sendGuestTeacherReportNotification(
                recipients,
                `${getAppUrl(req)}/admin/reports`
              );
            }
          } catch (notificationError) {
            console.error("Unable to send report notification:", notificationError);
          }
        }
      }
   

    return NextResponse.json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Server Error:", error);

    return NextResponse.json(
      {
        error: "Insert failed",
      },
      {
        status: 500,
      }
    );
  }
}
