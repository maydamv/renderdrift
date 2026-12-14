import fs from 'fs';
import path from 'path';
import fastifyStatic from '@fastify/static';

export default async function imagesRoutes(fastify) {
  // Ensure directories exist
  const dirs = [
    path.resolve('baselines'),
    path.resolve('output'),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Serve baseline images under /images/baselines/*
  await fastify.register(fastifyStatic, {
    root: path.resolve('baselines'),
    prefix: '/images/baselines/',
    decorateReply: false,
  });

  // Serve run output images under /images/output/*
  await fastify.register(fastifyStatic, {
    root: path.resolve('output'),
    prefix: '/images/output/',
    decorateReply: false,
  });
}
