import { PrismaClient, UserRole, SessionShift } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Bắt đầu khởi tạo dữ liệu mẫu Báo giảng Đam San (V2)...');

  const existingUserCount = await prisma.user.count();

  // Nếu DB đã có dữ liệu thật của trường: CHỈ bổ sung danh mục 17 môn học còn thiếu, tuyệt đối KHÔNG tạo lại tổ/giáo viên mẫu
  if (existingUserCount > 0) {
    const baseSubjects = [
      { code: 'TOAN', name: 'Toán', shortName: 'TO' },
      { code: 'VAT_LI', name: 'Vật lí', shortName: 'LI' },
      { code: 'HOA_HOC', name: 'Hóa học', shortName: 'HO' },
      { code: 'SINH_HOC', name: 'Sinh học', shortName: 'SI' },
      { code: 'TIN_HOC', name: 'Tin học', shortName: 'TI' },
      { code: 'CONG_NGHE_CN', name: 'Công nghệ Công nghiệp', shortName: 'CNCN' },
      { code: 'CONG_NGHE_NN', name: 'Công nghệ Nông nghiệp', shortName: 'CNNN' },
      { code: 'NGU_VAN', name: 'Ngữ văn', shortName: 'VA' },
      { code: 'LICH_SU', name: 'Lịch sử', shortName: 'SU' },
      { code: 'DIA_LI', name: 'Địa lí', shortName: 'DI' },
      { code: 'GDKT_PL', name: 'GDKT & PL', shortName: 'CD' },
      { code: 'TIENG_ANH', name: 'Tiếng Anh', shortName: 'NN' },
      { code: 'GDTC', name: 'GDTC', shortName: 'TD' },
      { code: 'GDQP_AN', name: 'GDQP & AN', shortName: 'QP' },
      { code: 'SHL', name: 'Sinh hoạt lớp', shortName: 'SH' },
      { code: 'GDDP', name: 'Giáo dục địa phương', shortName: 'GDĐP' },
      { code: 'HDTN_HN', name: 'HĐTN - Hướng nghiệp', shortName: 'TN-HN' },
    ];
    for (const s of baseSubjects) {
      await prisma.subject.upsert({
        where: { code: s.code },
        update: { shortName: s.shortName },
        create: { code: s.code, name: s.name, shortName: s.shortName, subjectGroupId: null },
      });
    }
    const defaultUnionDuties = [
      { code: 'BI_THU_DOAN', name: 'Bí thư Đoàn trường', reducedPeriodsPerWeek: 0, isCoordinatorRole: false },
      { code: 'PHO_BI_THU_DOAN', name: 'Phó Bí thư Đoàn trường', reducedPeriodsPerWeek: 0, isCoordinatorRole: false },
    ];
    for (const d of defaultUnionDuties) {
      await prisma.dutyCatalog.upsert({
        where: { code: d.code },
        update: {},
        create: d,
      });
    }
    console.log('DB đã có dữ liệu thật -> Chỉ đồng bộ danh mục 17 môn học và 2 kiêm nhiệm Đoàn trường mặc định, không tạo lại tổ/giáo viên mẫu.');
    return;
  }

  const defaultHash = await bcrypt.hash('DamSan@2026', 10);

  // 1. Tạo Tổ chuyên môn mẫu
  const toKhtn = await prisma.subjectGroup.upsert({
    where: { code: 'TO_KHTN' },
    update: {},
    create: { code: 'TO_KHTN', name: 'Tổ Khoa học Tự nhiên' },
  });

  const toKhxh = await prisma.subjectGroup.upsert({
    where: { code: 'TO_KHXH' },
    update: {},
    create: { code: 'TO_KHXH', name: 'Tổ Khoa học Xã hội' },
  });

  // 2. Tạo đầy đủ danh mục Môn học chuẩn THPT Đam San
  const subjects = [
    { code: 'TOAN', name: 'Toán', shortName: 'TO', subjectGroupId: toKhtn.id },
    { code: 'VAT_LI', name: 'Vật lí', shortName: 'LI', subjectGroupId: toKhtn.id },
    { code: 'HOA_HOC', name: 'Hóa học', shortName: 'HO', subjectGroupId: toKhtn.id },
    { code: 'SINH_HOC', name: 'Sinh học', shortName: 'SI', subjectGroupId: toKhtn.id },
    { code: 'TIN_HOC', name: 'Tin học', shortName: 'TI', subjectGroupId: toKhtn.id },
    { code: 'CONG_NGHE_CN', name: 'Công nghệ Công nghiệp', shortName: 'CNCN', subjectGroupId: toKhtn.id },
    { code: 'CONG_NGHE_NN', name: 'Công nghệ Nông nghiệp', shortName: 'CNNN', subjectGroupId: toKhtn.id },
    { code: 'NGU_VAN', name: 'Ngữ văn', shortName: 'VA', subjectGroupId: toKhxh.id },
    { code: 'LICH_SU', name: 'Lịch sử', shortName: 'SU', subjectGroupId: toKhxh.id },
    { code: 'DIA_LI', name: 'Địa lí', shortName: 'DI', subjectGroupId: toKhxh.id },
    { code: 'GDKT_PL', name: 'GDKT & PL', shortName: 'CD', subjectGroupId: toKhxh.id },
    { code: 'TIENG_ANH', name: 'Tiếng Anh', shortName: 'NN', subjectGroupId: toKhxh.id },
    { code: 'GDTC', name: 'GDTC', shortName: 'TD', subjectGroupId: toKhtn.id },
    { code: 'GDQP_AN', name: 'GDQP & AN', shortName: 'QP', subjectGroupId: toKhxh.id },
    { code: 'SHL', name: 'Sinh hoạt lớp', shortName: 'SH', subjectGroupId: null },
    { code: 'GDDP', name: 'Giáo dục địa phương', shortName: 'GDĐP', subjectGroupId: null },
    { code: 'HDTN_HN', name: 'HĐTN - Hướng nghiệp', shortName: 'TN-HN', subjectGroupId: null },
  ];
  for (const s of subjects) {
    await prisma.subject.upsert({
      where: { code: s.code },
      update: { shortName: s.shortName },
      create: s,
    });
  }

  // 3. Tạo Tài khoản mẫu theo đúng vai trò trường THPT
  const usersData = [
    {
      username: 'admin',
      fullName: 'Quản trị hệ thống',
      role: UserRole.ADMIN,
      isTeaching: false,
      mustChangePassword: false, // Cho phép đăng nhập kiểm thử ngay ở bản local
    },
    {
      username: 'hieutruong',
      fullName: 'Hiệu trưởng (Mẫu)',
      role: UserRole.PRINCIPAL,
      isTeaching: true,
      mustChangePassword: false,
    },
    {
      username: 'pht.chuyenmon',
      fullName: 'Phó Hiệu trưởng chuyên môn (Mẫu)',
      role: UserRole.DEPUTY_PRINCIPAL,
      isTeaching: true,
      mustChangePassword: false,
    },
    {
      username: 'ttcm.khxh',
      fullName: 'Tổ trưởng KHXH (Mẫu)',
      role: UserRole.SUBJECT_HEAD,
      isTeaching: true,
      subjectGroupId: toKhxh.id,
      mustChangePassword: false,
    },
    {
      username: 'gv.diali',
      fullName: 'Giáo viên Địa lí (Mẫu)',
      role: UserRole.TEACHER,
      isTeaching: true,
      subjectGroupId: toKhxh.id,
      mustChangePassword: false,
    },
  ];

  const createdUsers: Record<string, string> = {};
  for (const u of usersData) {
    const saved = await prisma.user.upsert({
      where: { username: u.username },
      update: {},
      create: { ...u, passwordHash: defaultHash },
    });
    createdUsers[u.username] = saved.id;
  }

  // Gán Tổ trưởng tổ KHXH
  if (createdUsers['ttcm.khxh']) {
    await prisma.subjectGroup.update({
      where: { id: toKhxh.id },
      data: { headTeacherId: createdUsers['ttcm.khxh'] },
    });
  }

  // 4. Danh mục kiêm nhiệm mẫu
  const duties = [
    { code: 'GVCN', name: 'Giáo viên chủ nhiệm', reducedPeriodsPerWeek: 4, isCoordinatorRole: false },
    { code: 'TTCM', name: 'Tổ trưởng chuyên môn', reducedPeriodsPerWeek: 3, isCoordinatorRole: false },
    { code: 'TPCM', name: 'Tổ phó chuyên môn', reducedPeriodsPerWeek: 1, isCoordinatorRole: false },
    { code: 'BI_THU_DOAN', name: 'Bí thư Đoàn trường', reducedPeriodsPerWeek: 0, isCoordinatorRole: false },
    { code: 'PHO_BI_THU_DOAN', name: 'Phó Bí thư Đoàn trường', reducedPeriodsPerWeek: 0, isCoordinatorRole: false },
  ];
  for (const d of duties) {
    await prisma.dutyCatalog.upsert({
      where: { code: d.code },
      update: {},
      create: d,
    });
  }

  // 5. Năm học mặc định 2026-2027 & định mức tiết chuẩn
  const year = await prisma.academicYear.upsert({
    where: { name: '2026-2027' },
    update: {},
    create: {
      name: '2026-2027',
      startDate: new Date('2026-09-05'),
      endDate: new Date('2027-05-31'),
      isCurrent: true,
    },
  });

  const existingRules = await prisma.workloadRule.count({ where: { academicYearId: year.id } });
  if (existingRules === 0) {
    await prisma.workloadRule.createMany({
      data: [
        { academicYearId: year.id, role: UserRole.TEACHER, standardPeriods: 17, effectiveFrom: new Date('2026-09-05') },
        { academicYearId: year.id, role: UserRole.SUBJECT_HEAD, standardPeriods: 17, effectiveFrom: new Date('2026-09-05') },
        { academicYearId: year.id, role: UserRole.DEPUTY_PRINCIPAL, standardPeriods: 4, effectiveFrom: new Date('2026-09-05') },
        { academicYearId: year.id, role: UserRole.PRINCIPAL, standardPeriods: 2, effectiveFrom: new Date('2026-09-05') },
      ],
    });
  }

  // 6. Khung tiết học chuẩn (Thứ 2..7, Sáng 5 tiết + Chiều 3 tiết)
  const morningTimes = [
    ['07:00', '07:45'],
    ['07:50', '08:35'],
    ['08:50', '09:35'],
    ['09:40', '10:25'],
    ['10:30', '11:15'],
  ];
  const afternoonTimes = [
    ['13:30', '14:15'],
    ['14:20', '15:05'],
    ['15:20', '16:05'],
  ];

  for (let day = 2; day <= 7; day++) {
    for (let i = 0; i < morningTimes.length; i++) {
      await prisma.timeSlot.upsert({
        where: { dayOfWeek_shift_periodNumber: { dayOfWeek: day, shift: SessionShift.MORNING, periodNumber: i + 1 } },
        update: {},
        create: {
          dayOfWeek: day,
          shift: SessionShift.MORNING,
          periodNumber: i + 1,
          startTime: morningTimes[i][0],
          endTime: morningTimes[i][1],
        },
      });
    }
    for (let i = 0; i < afternoonTimes.length; i++) {
      await prisma.timeSlot.upsert({
        where: { dayOfWeek_shift_periodNumber: { dayOfWeek: day, shift: SessionShift.AFTERNOON, periodNumber: i + 1 } },
        update: {},
        create: {
          dayOfWeek: day,
          shift: SessionShift.AFTERNOON,
          periodNumber: i + 1,
          startTime: afternoonTimes[i][0],
          endTime: afternoonTimes[i][1],
        },
      });
    }
  }

  console.log('Hoàn tất khởi tạo dữ liệu mẫu! Mật khẩu mặc định tài khoản mẫu: DamSan@2026');
}

main()
  .catch((e) => {
    console.error('Lỗi khi chạy seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
