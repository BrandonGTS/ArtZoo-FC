import homeStyles from '../home/home-preview.module.css';
import PreviewHeader from '../preview-header';
import ActivitiesCalendar from './activities-calendar';

export default function ActivitiesPreviewContent() {
  return (
    <div className={homeStyles.pageContent}>
      <PreviewHeader announcement="部队合照请提前到海雾村的部队小屋集合。">
        <div className={homeStyles.hero}>
          <h1 className={homeStyles.visuallyHidden}>活动广场</h1>
          <div className={homeStyles.title} lang="en" aria-hidden="true">
            Guild <em>Events</em>
          </div>
          <p className={homeStyles.subtitle} aria-hidden="true">
            活动广场
          </p>
        </div>
      </PreviewHeader>

      <ActivitiesCalendar />
    </div>
  );
}
