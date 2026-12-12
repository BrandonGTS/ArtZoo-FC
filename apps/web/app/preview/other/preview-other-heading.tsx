import styles from './preview-other.module.css';

export default function PreviewOtherHeading({ title }: { title: string }) {
  return <h1 className={styles.heading}>{title}</h1>;
}
