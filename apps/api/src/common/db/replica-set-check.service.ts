import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

@Injectable()
export class ReplicaSetCheckService implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onModuleInit(): Promise<void> {
    await this.verifyReplicaSetSupport();
  }

  /** Verifies MongoDB runs as a Replica Set and executes a probe ACID transaction. */
  async verifyReplicaSetSupport(): Promise<void> {
    await this.connection.asPromise();
    const db = this.connection.db;
    if (!db) {
      throw new Error('MongoDB database handle is not initialized');
    }

    const hello = await db.admin().command({ hello: 1 });
    if (typeof hello.setName !== 'string' || hello.setName.length === 0) {
      throw new Error(
        'MongoDB must run as a Replica Set (e.g., --replSet rs0) to support ACID transactions',
      );
    }

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {});
    } finally {
      await session.endSession();
    }
  }
}
