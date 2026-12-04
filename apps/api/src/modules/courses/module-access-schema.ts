type DatabaseError = { code?: string; message?: string } | null;

export function isMissingModuleColumn(error: DatabaseError): boolean {
  return error?.code === '42703' && /\ballowed_module_ids\b/.test(error.message ?? '');
}

export function isMissingStudentRecordings(error: DatabaseError): boolean {
  return error?.code === 'PGRST202' && /\bstudent_recordings\b/.test(error.message ?? '');
}
