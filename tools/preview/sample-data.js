window.hubPreviewSample = function (role) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  const profiles = [
    { user_id: 'demo-staff', name: '표본 직원', role: 'staff', dept: '진료실', job_group: 'clinical_consult' },
    { user_id: 'demo-desk', name: '표본 데스크', role: 'staff', dept: '데스크', job_group: 'desk' },
    { user_id: 'demo-chief', name: '표본 실장', role: 'chief', dept: '진료실', job_group: 'clinical_consult' },
    { user_id: 'demo-owner', name: '표본 원장', role: 'owner', dept: 'Dr.', job_group: 'doctor' }
  ].map(row => ({ ...row, approved: true, active: true, hire_date: '2023-02-01' }));
  const user = profiles.find(row => row.user_id === 'demo-' + role);
  const date = new Date(today + 'T12:00:00');
  date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  const week = new Intl.DateTimeFormat('en-CA').format(date);
  return {
    user,
    tables: {
      profiles,
      schedule_people: profiles.map((row, i) => ({
        id: 'demo-person-' + i, profile_user_id: row.user_id, name: row.name,
        dept: row.dept, job_group: row.job_group, active: true, included: true, sort_order: i
      })),
      schedules: [{ person_id: 'demo-person-0', user_id: 'demo-staff', week_start: week, day: 1, shift: 'work' }],
      schedule_weeks: [{ week_start: week, status: '초안' }],
      app_settings: [{ key: 'intro.show_mode', value: 'off' }],
      v_leave_balance: profiles.map(row => ({ user_id: row.user_id, balance: 8 })),
      onboarding_items: [{ id: 1, title: '교육 확인서', active: true }, { id: 2, title: '서약서', active: true }],
      notices: [{ id: 1, title: '시험 공지', body: '다음 주 회의 일정', created_at: today + 'T09:00:00' }],
      attendance_manual_entries: [{
        id: 1, user_id: user.user_id, work_date: today, clock_in: '08:52:00',
        clock_out: '18:30:00', status: '대기', created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString()
      }],
      payslips: [{ id: 1, month: today.slice(0, 7), user_id: user.user_id, issued: true, html: '<p>시험 명세서 · 100,000원</p>' }],
      consultation_inbox: [{
        id: 1, source: 'kakao', status: 'new', received_at: today + 'T10:00:00',
        sender_name: '가상 문의자', message: '예약 가능한 시간 문의합니다.'
      }]
    }
  };
};
