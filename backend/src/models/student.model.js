const { DataTypes, Model, ValidationError, ValidationErrorItem } = require("sequelize");

const bcrypt = require("bcrypt");

const SALT_ROUNDS = 10;

const { studentIdFromEmail, STUDENT_EMAIL_DOMAINS } = require('../services/studentIdentity');
const passwordError = message => new ValidationError(message, [
  new ValidationErrorItem(message, "Validation error", "password"),
]);

module.exports = (sequelize) => {
  class Student extends Model {
    // ใช้ตรวจรหัสผ่านตอน Login ภายหลัง
    async comparePassword(plainPassword) {
      if (!this.password_hash || typeof plainPassword !== "string" || !plainPassword) return false;
      return bcrypt.compare(
        plainPassword,
        this.password_hash,
      );
    }

    // ไม่ให้ password_hash หลุดออกไปใน Response
    toJSON() {
      const values = {
        ...this.get(),
      };

      delete values.password_hash;
      delete values.password;

      return values;
    }

    static associate(models) {
      Student.belongsTo(models.Teacher, { foreignKey: 'supervisor_teacher_id', as: 'supervisorTeacher', onDelete: 'SET NULL', onUpdate: 'CASCADE' });
      // ==============================
      // Student Profile
      // ==============================

      Student.hasOne(
        models.StudentProfile,
        {
          foreignKey: "student_id",
          as: "profile",
          onDelete: "CASCADE",
        },
      );

      Student.hasMany(
        models.StudentFile,
        {
          foreignKey: "student_id",
          as: "files",
          onDelete: "CASCADE",
        },
      );

      Student.hasMany(
        models.CoopRequest,
        {
          foreignKey: "student_id",
          as: "coopRequests",
          onDelete: "CASCADE",
          onUpdate: "CASCADE",
        },
      );

      // ==============================
      // Mentor
      // นักศึกษา 1 คน
      // มีพี่เลี้ยง 1 คน
      // ==============================

      Student.hasOne(
        models.Mentor,
        {
          foreignKey: "student_id",
          as: "mentor",
          onDelete: "CASCADE",
          onUpdate: "CASCADE",
        },
      );

      // ==============================
      // อาจารย์ที่ปรึกษา
      // ==============================

      Student.belongsTo(
        models.Teacher,
        {
          foreignKey:
            "advisor_teacher_id",
          as: "advisorTeacher",
          onDelete: "SET NULL",
          onUpdate: "CASCADE",
        },
      );

      // ==============================
      // อาจารย์ที่ปรึกษาสหกิจศึกษา
      // = อาจารย์นิเทศ
      // ==============================

      Student.belongsTo(
        models.Teacher,
        {
          foreignKey:
            "coop_advisor_teacher_id",
          as: "coopAdvisorTeacher",
          onDelete: "SET NULL",
          onUpdate: "CASCADE",
        },
      );
    }
  }

  Student.init(
    {
      id: {
        type: DataTypes.UUID,
        defaultValue:
          DataTypes.UUIDV4,
        primaryKey: true,
      },

      student_id: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: {
          msg:
            "รหัสประจำตัวนักศึกษานี้มีอยู่ในระบบแล้ว",
        },
        validate: {
          notEmpty: {
            msg:
              "กรุณากรอกรหัสประจำตัวนักศึกษา",
          },
        },
      },

      email: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: {
          msg:
            "อีเมลนี้ถูกใช้สมัครไปแล้ว",
        },
        validate: {
          notEmpty: {
            msg: "กรุณากรอกอีเมล",
          },

          isEmail: {
            msg:
              "รูปแบบอีเมลไม่ถูกต้อง",
          },

          isKmutnbEmail(value) {
            if (
              !value ||
              !STUDENT_EMAIL_DOMAINS.some(domain => value.toLowerCase().endsWith(`@${domain}`))
            ) {
              throw new Error(
                'ต้องใช้อีเมลมหาวิทยาลัย @kmutnb.ac.th หรือโดเมนนักศึกษาเดิมที่ระบบรองรับ',
              );
            }
          },
        },

        set(value) {
          this.setDataValue(
            "email",
            value
              ? value
                  .toLowerCase()
                  .trim()
              : value,
          );
        },
      },

      password_hash: {
        type: DataTypes.STRING,
        allowNull: true,
      },

      // ไม่เก็บลง Database
      // รับ plain password ชั่วคราวแล้วนำไป hash
      password: {
        type: DataTypes.VIRTUAL,
        // Creation requirements are enforced by the hook's server-only context.
        allowNull: true,
        validate: {
          notEmpty: {
            msg:
              "กรุณากรอกรหัสผ่าน",
          },

          len: {
            args: [8, 100],
            msg:
              "รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร",
          },
        },
      },

      first_name: {
        type: DataTypes.STRING,
        // Google-only accounts may complete their Thai names in the Dashboard.
        allowNull: true,
        validate: {
          notEmpty: {
            msg: "กรุณากรอกชื่อ",
          },
        },
      },

      last_name: {
        type: DataTypes.STRING,
        allowNull: true,
        validate: {
          notEmpty: {
            msg:
              "กรุณากรอกนามสกุล",
          },
        },
      },

      major: {
        type: DataTypes.STRING,
        allowNull: true,
      },

      year_level: {
        type: DataTypes.INTEGER,
        allowNull: true,
        validate: {
          min: {
            args: [1],
            msg:
              "ชั้นปีต้องไม่น้อยกว่า 1",
          },

          max: {
            args: [4],
            msg:
              "ชั้นปีต้องไม่เกิน 4",
          },
        },
      },

      gpa: {
        type:
          DataTypes.DECIMAL(
            3,
            2,
          ),
        allowNull: true,
        validate: {
          min: {
            args: [0],
            msg:
              "GPA ต้องไม่น้อยกว่า 0",
          },

          max: {
            args: [4],
            msg:
              "GPA ต้องไม่เกิน 4",
          },
        },
      },

      profile_image: {
        type: DataTypes.STRING,
        allowNull: true,
      },

      track: {
        type: DataTypes.ENUM(
          "internship",
          "co_op",
        ),
        allowNull: false,
        defaultValue: "co_op",
      },

      status: {
        type: DataTypes.ENUM(
          "pending",
          "searching",
          "placed",
          "in_progress",
          "completed",
        ),
        allowNull: false,
        defaultValue:
          "pending",
      },

      // ==============================
      // อาจารย์ที่ปรึกษา
      // ==============================

      advisor_teacher_id: {
        type: DataTypes.UUID,
        allowNull: true,
        references: {
          model: "teachers",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "SET NULL",
      },

      // ==============================
      // อาจารย์ที่ปรึกษาสหกิจศึกษา
      // Project Advisor เดิม; Supervisor แยกใน supervisor_teacher_id
      // ==============================

      coop_advisor_teacher_id: {
        type: DataTypes.UUID,
        allowNull: true,
        references: {
          model: "teachers",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "SET NULL",
      },
      // Week 5: supervisor is independent of the existing project advisor.
      supervisor_teacher_id: {
        type: DataTypes.UUID, allowNull: true,
        references: { model: 'teachers', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL',
      },
    },

    {
      sequelize,
      modelName: "Student",
      tableName: "students",
      underscored: true,
      timestamps: true,

      hooks: {
        beforeValidate:
          async (student, options = {}) => {
            const googleOnly = student.isNewRecord && options.googleOnlyCreation === true;
            if (googleOnly) {
              if (!options.transaction || student.password != null || student.password_hash != null
                || !studentIdFromEmail(student.email || "")) {
                throw passwordError("ข้อมูลการสมัครด้วย Google ไม่ถูกต้อง");
              }
              student.password_hash = null;
            } else if (student.isNewRecord && (typeof student.password !== "string" || !student.password.trim())) {
              throw passwordError("กรุณากรอกรหัสผ่าน");
            }
            if (student.isNewRecord && !googleOnly) {
              for (const field of ["first_name", "last_name"]) {
                if (typeof student[field] !== "string" || !student[field].trim()) {
                  throw new ValidationError("กรุณากรอกชื่อและนามสกุล", [
                    new ValidationErrorItem("กรุณากรอกชื่อและนามสกุล", "Validation error", field),
                  ]);
                }
              }
            }
            if (!student.isNewRecord && student.changed("password_hash") && student.password_hash == null
              && student.previous("password_hash") != null) {
              throw passwordError("ไม่สามารถลบรหัสผ่านบัญชีเดิมได้");
            }
            if (student.password != null && (typeof student.password !== "string" || !student.password.trim()
              || Buffer.byteLength(student.password, "utf8") > 72)) {
              throw passwordError("รหัสผ่านต้องไม่เป็นช่องว่างล้วน และมีขนาดไม่เกิน 72 ไบต์");
            }
            if (
              student.password
            ) {
              student.password_hash =
                await bcrypt.hash(
                  student.password,
                  SALT_ROUNDS,
                );
            }
          },
      },
    },
  );

  return Student;
};
