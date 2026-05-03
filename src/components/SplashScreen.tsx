import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Fingerprint, GraduationCap } from 'lucide-react';

interface SplashScreenProps {
  isLoading: boolean;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ isLoading }) => {
  return (
    <AnimatePresence>
      {isLoading && (
        <motion.div
          initial={{ opacity: 1 }}
          exit={{ 
            opacity: 0,
            transition: { duration: 0.8, ease: [0.43, 0.13, 0.23, 0.96] } 
          }}
          className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-white overflow-hidden touch-none select-none"
        >
          <div className="relative flex flex-col items-center">
            {/* Logo Animation */}
            <motion.div
              initial={{ scale: 0.8, opacity: 0, rotate: -10 }}
              animate={{ 
                scale: 1, 
                opacity: 1, 
                rotate: 0,
                transition: { duration: 0.6, ease: "easeOut" }
              }}
              className="relative mb-8"
            >
              <div className="absolute inset-0 bg-primary/20 blur-3xl rounded-full scale-150 animate-pulse" />
              <div className="relative flex items-center justify-center w-24 h-24 bg-primary rounded-3xl shadow-2xl rotate-3 transform hover:rotate-0 transition-transform duration-500">
                <Fingerprint className="w-12 h-12 text-white" />
              </div>
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.3 }}
                className="absolute -top-2 -right-2 bg-accent p-2 rounded-xl shadow-lg border-2 border-white"
              >
                <GraduationCap className="w-4 h-4 text-primary" />
              </motion.div>
            </motion.div>

            {/* Text Animation */}
            <div className="text-center">
              <motion.h1
                initial={{ y: 20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ delay: 0.4, duration: 0.5 }}
                className="text-4xl font-black tracking-tighter text-slate-900 mb-1"
              >
                ATTENDIX
              </motion.h1>
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ delay: 0.6, duration: 0.8, ease: "circOut" }}
                className="h-1 w-12 bg-primary mx-auto mb-3 rounded-full origin-center"
              />
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.8 }}
                className="text-xs font-black tracking-[0.3em] text-slate-400 uppercase flex flex-col items-center gap-1"
              >
                <span>By</span>
                <span className="text-primary font-mono tracking-normal">Fidetvmedia Studio</span>
              </motion.p>
            </div>

            {/* Professional Loader */}
            <div className="mt-16 w-48 h-1 bg-slate-100 rounded-full overflow-hidden">
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: "100%" }}
                transition={{ 
                  repeat: Infinity, 
                  duration: 1.5, 
                  ease: "easeInOut" 
                }}
                className="w-full h-full bg-gradient-to-r from-transparent via-primary to-transparent"
              />
            </div>
          </div>
          
          {/* Background Accents */}
          <motion.div 
            animate={{ 
              rotate: 360,
              scale: [1, 1.1, 1],
            }}
            transition={{ duration: 20, repeat: Infinity, ease: "linear" }}
            className="absolute -bottom-32 -left-32 w-64 h-64 bg-primary/5 rounded-full blur-3xl"
          />
          <motion.div 
            animate={{ 
              rotate: -360,
              scale: [1, 1.2, 1],
            }}
            transition={{ duration: 25, repeat: Infinity, ease: "linear" }}
            className="absolute -top-32 -right-32 w-80 h-80 bg-accent/5 rounded-full blur-3xl"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
};
