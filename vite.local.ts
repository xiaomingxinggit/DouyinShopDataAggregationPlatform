import type { UserConfig } from 'vite'

// Web 和桌面渲染页只能通过任务接口读取报表，不加载旧推送服务的环境变量。
const privateDirectories = ['**/backend/data/**', '**/output/**']

export const localConfig = {
  base: './',
  envDir: false,
  server: {
    host: '127.0.0.1',
    cors: false,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', ...privateDirectories] },
    watch: { ignored: privateDirectories },
  },
} satisfies UserConfig
