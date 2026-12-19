import styles from './page.module.css';

export default function HomePage() {
  return (
    <main className={styles.main}>
      <h1 className={styles.title}>Bholtav</h1>
      <p className={styles.subtitle}>Buy and sell used products near you.</p>
    </main>
  );
}
