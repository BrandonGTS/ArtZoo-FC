import styles from './preview-icon-controls.module.css';

export default function PreviewOperationIcon() {
  return (
    <svg
      className={styles.operationIcon}
      width={9}
      height={9}
      viewBox="0 0 9 9"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx={1} cy={4.5} r={1} />
      <circle cx={4.5} cy={4.5} r={1} />
      <circle cx={8} cy={4.5} r={1} />
    </svg>
  );
}
