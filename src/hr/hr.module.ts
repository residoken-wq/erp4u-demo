import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HrController } from './hr.controller';
import { HrMeController } from './hr-me.controller';
import { HrSensitiveInterceptor } from './hr-sensitive.interceptor';
import { HrService } from './hr.service';
import { Employee } from './entities/employee.entity';
import { Attendance } from './entities/attendance.entity';
import { LeaveRequest } from './entities/leave-request.entity';
import { LeaveEntitlement } from './entities/leave-entitlement.entity';
import { AssetAssignment } from './entities/asset-assignment.entity';
import { Payslip } from './entities/payslip.entity';
import { TrainingPlan } from './entities/training-plan.entity';
import { WorkShift } from './entities/work-shift.entity';
import { JobPost } from './entities/job-post.entity';
import { Candidate } from './entities/candidate.entity';
import { Assessment } from './entities/assessment.entity';
import { Interview } from './entities/interview.entity';
import { ReviewQuestion } from './entities/review-question.entity';
import { ReviewCampaign } from './entities/review-campaign.entity';
import { EmployeeReview } from './entities/employee-review.entity';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { EmailService } from '../common/services/email.service';
import { AuthModule } from '../auth/auth.module';
import { FinanceModule } from '../finance/finance.module';
import { HrReviewQuestionsSeedService } from './hr-review-questions-seed.service';

@Module({
    imports: [
        TypeOrmModule.forFeature([
            Employee,
            Attendance,
            LeaveRequest,
            LeaveEntitlement,
            AssetAssignment,
            Payslip,
            TrainingPlan,
            WorkShift,
            JobPost,
            Candidate,
            Assessment,
            Interview,
            ReviewQuestion,
            ReviewCampaign,
            EmployeeReview,
            ActivityLog,
        ]),
        AuthModule,
        forwardRef(() => FinanceModule),
    ],
    controllers: [HrController, HrMeController],
    providers: [HrSensitiveInterceptor, HrService, EmailService, HrReviewQuestionsSeedService],
    exports: [HrService, HrReviewQuestionsSeedService],
})
export class HrModule { }


