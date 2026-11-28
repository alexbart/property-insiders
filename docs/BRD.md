# Business Requirements Document

## Project: Property Insiders Commercial Agency Ltd.

### 1. Overview

Property Insiders is a commercial property management platform designed for Property Insiders Commercial Agency Ltd. The system will manage properties, landlords, tenants, leases, rent collection, maintenance, and brokerage operations.

### 2. Business Context

- **Company**: Property Insiders Commercial Agency Ltd.
- **Domain**: Commercial property management and brokerage
- **Target Users**: Property managers, landlords, tenants, brokers, administrators
- **Geographic Focus**: Kenya (M-Pesa integration required)

### 3. Core Business Capabilities (Future Milestones)

#### 3.1 Property Registration
- Register commercial properties with details (location, type, size, amenities)
- Property categorization (office, retail, industrial, mixed-use)
- Floor/unit management

#### 3.2 Landlord Management
- Landlord onboarding and profile management
- Document management (ID, title deeds, contracts)
- Communication preferences

#### 3.3 Tenant Management
- Tenant onboarding and profiling
- Lease assignment and tracking
- Communication and notice management

#### 3.4 Lease Management
- Lease creation, renewal, termination
- Rent escalation schedules
- Lease document management

#### 3.5 Rent Collection
- Invoice generation and distribution
- Payment tracking (M-Pesa, bank transfer, cash)
- Arrears management and penalty calculations
- Receipt generation

#### 3.6 Maintenance Workflows
- Maintenance request submission and tracking
- Vendor management
- Work order management
- Cost tracking and approval

#### 3.7 Vacation Notices
- Notice period management
- Exit inspection coordination
- Deposit refund processing

#### 3.8 Brokerage Listings
- Property listing for lease/sale
- Broker assignment and commission tracking
- Inquiry management

### 4. Foundational Requirements (Milestone 001)

#### 4.1 Audit Logging
- Mandatory from project inception
- Transactional audit records for all data modifications
- Support for authenticated and system actors
- Append-only through ordinary application interfaces
- No user-facing CRUD for audit records

#### 4.2 Technical Foundation
- Modern, maintainable technology stack
- Type-safe development (TypeScript strict mode)
- Comprehensive testing strategy
- CI/CD pipeline
- Production-ready deployment configuration

### 5. Non-Functional Requirements

#### 5.1 Security
- No secrets in code or logs
- Structured logging with secret redaction
- Environment variable validation
- No stack traces in production responses

#### 5.2 Reliability
- Graceful shutdown handling
- Health check endpoints
- Database readiness verification
- Transaction rollback support for audit

#### 5.3 Observability
- Request ID tracking
- Structured JSON logging (Pino)
- OpenAPI/Swagger documentation
- Centralized error handling

#### 5.4 Maintainability
- Clear separation of concerns (frontend/backend)
- Business logic separate from HTTP controllers
- Zod validation for external inputs
- Consistent naming conventions

#### 5.5 Deployment
- Vercel-compatible (serverless-ready)
- No persistent local file storage assumptions
- No in-memory session assumptions
- Separate preview/production configurations

### 6. Constraints

- Node.js 22 LTS
- pnpm workspaces
- PostgreSQL database
- No microservices, Redis, or message brokers without architectural approval
- No business entity implementation beyond audit foundation in Milestone 001

### 7. Acceptance Criteria for Milestone 001

- Project installs from clean checkout
- Frontend and backend build successfully
- TypeScript and linting pass
- All tests pass
- Prisma configuration and migrations verified
- Swagger UI accessible at `/api/docs`
- OpenAPI JSON accessible and valid at `/api/openapi.json`
- Health endpoints functional
- Audit foundation tested (persistence + transaction rollback)
- GitHub Actions CI passes
- Vercel preview deployment verified
- Documentation complete