import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  dashboard,
  exportReport,
  myPortfolio,
  myTenancies,
  options,
  readReport,
} from './portfolio-controller';

export const portfolioRouter = Router();
const signedIn = asyncHandler(authenticate);
portfolioRouter.get('/dashboard/summary', signedIn, asyncHandler(dashboard));
portfolioRouter.get('/me/portfolio', signedIn, asyncHandler(myPortfolio));
portfolioRouter.get('/me/tenancies', signedIn, asyncHandler(myTenancies));
portfolioRouter.get('/portfolio/options', signedIn, asyncHandler(options));
portfolioRouter.get(
  '/portfolio/exports/:reportType',
  signedIn,
  asyncHandler(exportReport)
);
portfolioRouter.get(
  '/portfolio/:reportType',
  signedIn,
  asyncHandler(readReport)
);
