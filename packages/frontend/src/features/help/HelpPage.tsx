import { handoverUiEnabled } from '@/features/inspections/InspectionHandoversPage';
import { ArrowUpRight, BookOpen } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { helpTopics } from './topics';
import signIn from './images/sign-in.jpg';
import portfolio from './images/portfolio.jpg';
import properties from './images/properties.jpg';

const landlordScreenshots = [
  { src: signIn, caption: 'Sign in with your own account.' },
  { src: portfolio, caption: 'My portfolio summarises properties linked to your account.' },
  { src: properties, caption: 'The Properties report includes search, filters and CSV export where available.' },
];

export function HelpPage(): JSX.Element {
  const { hasRole, hasPermission } = useAuth();
  const topics = helpTopics.filter((topic) =>
    (!topic.handoverUat || handoverUiEnabled) &&
    (!topic.roles || topic.roles.some(hasRole)) &&
    (!topic.permissions || topic.permissions.every(hasPermission)),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-7">
      <header>
        <h1 className="flex items-center gap-2 text-3xl font-semibold text-slate-900">
          <BookOpen className="h-6 w-6 text-teal-700" aria-hidden="true" />
          Help
        </h1>
        <p className="mt-2 text-slate-600">Step-by-step guides for the tools available to your account.</p>
      </header>
      <nav aria-label="Help topics" className="flex flex-wrap gap-2">
        {topics.map(({ id, title }) => (
          <a key={id} href={'#help-' + id} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 focus-ring">
            {title}
          </a>
        ))}
      </nav>
      <div className="space-y-4">
        {topics.map((topic) => (
          <section id={'help-' + topic.id} key={topic.id} aria-labelledby={'title-' + topic.id}
            className="scroll-mt-32 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
            <h2 id={'title-' + topic.id} className="text-xl font-semibold text-slate-900">{topic.title}</h2>
            <p className="mt-2 text-sm text-slate-600">{topic.intro}</p>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
              {topic.steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
            {topic.note && <p className="mt-4 rounded-md bg-slate-50 p-3 text-sm text-slate-700">{topic.note}</p>}
            <Link to={topic.to} className="mt-4 inline-flex items-center gap-1.5 font-medium text-teal-700 hover:underline focus-ring">
              {topic.action} <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
            </Link>
            {topic.id === 'landlord' && (
              <details className="mt-4 border-t border-slate-200 pt-4">
                <summary className="cursor-pointer text-sm font-medium text-slate-900">See landlord portal screenshots</summary>
                <div className="mt-3 space-y-4">
                  <p className="text-sm text-slate-600">These examples use sample property data. Your navigation may show different links.</p>
                  {landlordScreenshots.map(({ src, caption }) => (
                    <figure key={src}>
                      <img src={src} alt={caption} loading="lazy" width={1100} height={730} className="h-auto w-full rounded-lg border" />
                      <figcaption className="mt-1 text-sm text-slate-600">{caption}</figcaption>
                    </figure>
                  ))}
                </div>
              </details>
            )}
          </section>
        ))}
      </div>
      <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
        Need a hand? Call Property Insiders on <a className="font-semibold text-teal-700 hover:underline" href="tel:+254723030033">+254 723 030 033</a>.
      </p>
    </div>
  );
}
