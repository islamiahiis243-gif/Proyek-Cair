-- Perketat RLS project_schedule_revisions agar 100% terisolasi per proyek/tenant seperti project_schedules
DROP POLICY IF EXISTS "project_schedule_revisions_select_policy" ON public.project_schedule_revisions;
CREATE POLICY "project_schedule_revisions_select_member"
  ON public.project_schedule_revisions FOR SELECT
  TO authenticated
  USING (check_user_project_access(project_id, (SELECT auth.uid())));

DROP POLICY IF EXISTS "project_schedule_revisions_insert_policy" ON public.project_schedule_revisions;
CREATE POLICY "project_schedule_revisions_insert_writer"
  ON public.project_schedule_revisions FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.check_user_project_write_access(project_schedule_revisions.project_id)));
